package controller

import (
	"bytes"
	"mime/multipart"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupInvoiceFileEnv(t *testing.T) (*gin.Engine, *model.User, *model.User, *model.InvoiceRequest) {
	t.Helper()
	prevDir, prevAddr, prevRedis := service.InvoiceFileDir, system_setting.ServerAddress, common.RedisEnabled
	service.InvoiceFileDir = t.TempDir()
	system_setting.ServerAddress = "https://console.example.com"
	common.RedisEnabled = false
	t.Cleanup(func() {
		service.InvoiceFileDir, system_setting.ServerAddress, common.RedisEnabled = prevDir, prevAddr, prevRedis
	})

	db, _ := newAuditTestDatabase(t, "sqlite", "")
	oldDB, oldLogDB := model.DB, model.LOG_DB
	model.DB, model.LOG_DB = db, db
	t.Cleanup(func() { model.DB, model.LOG_DB = oldDB, oldLogDB })
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.InvoiceRequest{}))

	admin := model.User{Username: "file-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AffCode: "file-admin"}
	alice := model.User{Username: "file-alice", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "file-alice"}
	bob := model.User{Username: "file-bob", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "file-bob"}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&alice).Error)
	require.NoError(t, db.Create(&bob).Error)

	invoice := model.InvoiceRequest{
		UserId: alice.Id, Status: model.InvoiceStatusPending, Version: 1,
		AmountCny: "100.00", Item: "软件服务费", InvoiceType: "normal",
		BuyerName: "Acme", Email: "billing@acme.example",
	}
	require.NoError(t, db.Create(&invoice).Error)

	router := gin.New()
	router.Use(func(c *gin.Context) {
		id, _ := strconv.Atoi(c.GetHeader("X-Test-User"))
		c.Set("id", id)
	})
	router.POST("/admin/invoices/:id/file", AdminUploadInvoiceFile)
	router.GET("/user/invoices/:id/file", DownloadInvoiceFile)
	return router, &admin, &alice, &invoice
}

func uploadInvoicePDF(t *testing.T, router *gin.Engine, invoiceId, userId int, name string, content []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	part, err := w.CreateFormFile("file", name)
	require.NoError(t, err)
	_, err = part.Write(content)
	require.NoError(t, err)
	require.NoError(t, w.Close())
	req := httptest.NewRequest("POST", "/admin/invoices/"+strconv.Itoa(invoiceId)+"/file", &body)
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.Header.Set("X-Test-User", strconv.Itoa(userId))
	out := httptest.NewRecorder()
	router.ServeHTTP(out, req)
	return out
}

var testPDF = []byte("%PDF-1.4\ninvoice bytes\n%%EOF\n")

// TestAdminUploadInvoiceFile 上传 PDF 落盘 + file_name 入库，不碰乐观锁版本。
func TestAdminUploadInvoiceFile(t *testing.T) {
	router, admin, _, invoice := setupInvoiceFileEnv(t)

	out := uploadInvoicePDF(t, router, invoice.Id, admin.Id, "发票-1.pdf", testPDF)
	require.Equal(t, 200, out.Code, out.Body.String())

	var row model.InvoiceRequest
	require.NoError(t, model.DB.Where("id = ?", invoice.Id).Take(&row).Error)
	assert.Equal(t, "发票-1.pdf", row.FileName)
	assert.Equal(t, 1, row.Version)
	stored, err := service.ReadInvoiceFile(invoice.Id)
	require.NoError(t, err)
	assert.Equal(t, testPDF, stored)
}

// TestAdminUploadInvoiceFileRejectsNonPDF %PDF 魔数校验拒绝伪装文件。
func TestAdminUploadInvoiceFileRejectsNonPDF(t *testing.T) {
	router, admin, _, invoice := setupInvoiceFileEnv(t)
	out := uploadInvoicePDF(t, router, invoice.Id, admin.Id, "evil.pdf", []byte("MZ not a pdf at all"))
	assert.Contains(t, out.Body.String(), `"success":false`)
	var row model.InvoiceRequest
	require.NoError(t, model.DB.Where("id = ?", invoice.Id).Take(&row).Error)
	assert.Empty(t, row.FileName)
}

// TestDownloadInvoiceFileAccessMatrix 本人会话与签名链接放行；他人与坏签名 401。
func TestDownloadInvoiceFileAccessMatrix(t *testing.T) {
	router, admin, alice, invoice := setupInvoiceFileEnv(t)
	var bob model.User
	require.NoError(t, model.DB.Where("username = ?", "file-bob").Take(&bob).Error)

	require.Equal(t, 200, uploadInvoicePDF(t, router, invoice.Id, admin.Id, "inv.pdf", testPDF).Code)

	get := func(userId int, access string) *httptest.ResponseRecorder {
		url := "/user/invoices/" + strconv.Itoa(invoice.Id) + "/file"
		if access != "" {
			url += "?access=" + access
		}
		req := httptest.NewRequest("GET", url, nil)
		if userId > 0 {
			req.Header.Set("X-Test-User", strconv.Itoa(userId))
		}
		out := httptest.NewRecorder()
		router.ServeHTTP(out, req)
		return out
	}

	// 属主会话
	out := get(alice.Id, "")
	require.Equal(t, 200, out.Code)
	assert.Equal(t, "application/pdf", out.Header().Get("Content-Type"))
	assert.Equal(t, testPDF, out.Body.Bytes())
	assert.Contains(t, out.Header().Get("Content-Disposition"), "attachment")

	// 匿名 + 有效签名
	access, err := service.IssueInvoiceFileAccess(invoice.Id, alice.Id)
	require.NoError(t, err)
	require.Equal(t, 200, get(0, access).Code)

	// 匿名无签名 / 他人会话 / 签名绑定到其他 invoice 均拒绝
	assert.Equal(t, 401, get(0, "").Code)
	assert.Equal(t, 401, get(bob.Id, "").Code)
	otherAccess, err := service.IssueInvoiceFileAccess(invoice.Id+999, alice.Id)
	require.NoError(t, err)
	assert.Equal(t, 401, get(0, otherAccess).Code)
	assert.Equal(t, 401, get(0, strings.Repeat("a", 43)).Code)
}

// TestBuildInvoiceFileURL 签名直链含 access 参数且能通过 VerifyInvoiceFileAccess。
func TestBuildInvoiceFileURL(t *testing.T) {
	_, _, alice, invoice := setupInvoiceFileEnv(t)
	u, err := service.BuildInvoiceFileURL(invoice.Id, alice.Id)
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(u, "https://console.example.com/api/user/invoices/"))
	assert.Contains(t, u, "/file?access=")
	parts := strings.SplitN(u, "access=", 2)
	require.Len(t, parts, 2)
	assert.True(t, service.VerifyInvoiceFileAccess(parts[1], invoice.Id, alice.Id))
	assert.False(t, service.VerifyInvoiceFileAccess(parts[1], invoice.Id, alice.Id+1))
}
