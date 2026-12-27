package controller

import (
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestInvoiceRequestNotifiesReviewAdmins 用户提交开票申请后，有 invoice.review
// 权限的管理员收到站内通知；普通用户与无权限角色不收到。
func TestInvoiceRequestNotifiesReviewAdmins(t *testing.T) {
	prevEnabled := operation_setting.InvoiceEnabled
	prevItems, prevCats := operation_setting.InvoiceItemsText, operation_setting.InvoiceCategoriesText
	prevMaster, prevRedis := common.IsMasterNode, common.RedisEnabled
	t.Cleanup(func() {
		operation_setting.InvoiceEnabled = prevEnabled
		operation_setting.InvoiceItemsText, operation_setting.InvoiceCategoriesText = prevItems, prevCats
		common.IsMasterNode, common.RedisEnabled = prevMaster, prevRedis
	})
	operation_setting.InvoiceEnabled = true
	operation_setting.InvoiceItemsText, operation_setting.InvoiceCategoriesText = "", ""
	common.IsMasterNode, common.RedisEnabled = true, false

	db, _ := newAuditTestDatabase(t, "sqlite", "")
	oldDB, oldLogDB := model.DB, model.LOG_DB
	model.DB, model.LOG_DB = db, db
	t.Cleanup(func() { model.DB, model.LOG_DB = oldDB, oldLogDB })
	require.NoError(t, db.AutoMigrate(
		&model.User{}, &model.Option{}, &model.InvoiceRequest{},
		&model.TopUp{}, &model.SubscriptionOrder{}, &model.UserNotification{},
		&model.CasbinRule{}, &model.AuthzRole{},
	))
	require.NoError(t, authz.Init(db))

	admin := model.User{Username: "inv-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AffCode: "inv-admin"}
	alice := model.User{Username: "inv-alice", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "inv-alice", Quota: 100_000_000}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&alice).Error)
	// admin 基线应含 invoice.review。
	require.True(t, authz.Can(admin.Id, common.RoleAdminUser, authz.InvoiceReview))

	// 可开票余额：一条已到账的 CNY 在线充值。
	now := common.GetTimestamp()
	require.NoError(t, db.Create(&model.TopUp{
		UserId: alice.Id, Amount: 1, Money: 1000, TradeNo: "tu_cny_inv",
		PaymentMethod: "alipay", PaymentProvider: model.PaymentProviderEpay,
		Status: common.TopUpStatusSuccess, CreateTime: now, CompleteTime: now,
	}).Error)

	router := gin.New()
	router.Use(func(c *gin.Context) {
		id, _ := strconv.Atoi(c.GetHeader("X-Test-User"))
		role, _ := strconv.Atoi(c.GetHeader("X-Test-Role"))
		c.Set("id", id)
		c.Set("role", role)
	})
	router.POST("/user/invoices", CreateInvoice)

	body := `{"buyer_name":"Acme Corp","email":"billing@acme.example","amount_cny":"500.00","invoice_type":"normal","item":"Software service fee","settlement":"balance"}`
	req := httptest.NewRequest("POST", "/user/invoices", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Test-User", strconv.Itoa(alice.Id))
	req.Header.Set("X-Test-Role", strconv.Itoa(common.RoleCommonUser))
	out := httptest.NewRecorder()
	router.ServeHTTP(out, req)
	require.Equal(t, 200, out.Code)
	assert.Contains(t, out.Body.String(), `"success":true`)

	// 通知为异步 goroutine，轮询直到落库。
	require.Eventually(t, func() bool {
		var count int64
		db.Model(&model.UserNotification{}).
			Where("user_id = ? AND type = ?", admin.Id, dto.NotifyTypeInvoiceRequest).
			Count(&count)
		return count == 1
	}, 3*time.Second, 50*time.Millisecond)
	var note model.UserNotification
	require.NoError(t, db.Where("user_id = ? AND type = ?", admin.Id, dto.NotifyTypeInvoiceRequest).Take(&note).Error)
	assert.Contains(t, note.Content, "开票申请")

	// 普通用户不收到管理员通知。
	var other int64
	db.Model(&model.UserNotification{}).Where("user_id = ?", alice.Id).Count(&other)
	assert.Zero(t, other)
}

// TestInvoiceIssuedNotifiesUser 管理员出票后，申请用户收到站内通知，
// 内容包含发票文件链接。
func TestInvoiceIssuedNotifiesUser(t *testing.T) {
	prevRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = prevRedis })

	db, _ := newAuditTestDatabase(t, "sqlite", "")
	oldDB, oldLogDB := model.DB, model.LOG_DB
	model.DB, model.LOG_DB = db, db
	t.Cleanup(func() { model.DB, model.LOG_DB = oldDB, oldLogDB })
	require.NoError(t, db.AutoMigrate(
		&model.User{}, &model.InvoiceRequest{}, &model.UserNotification{},
		&model.CasbinRule{}, &model.AuthzRole{},
	))
	require.NoError(t, authz.Init(db))

	admin := model.User{Username: "issue-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AffCode: "issue-admin"}
	alice := model.User{Username: "issue-alice", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "issue-alice"}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&alice).Error)

	invoice := model.InvoiceRequest{
		UserId: alice.Id, Status: model.InvoiceStatusPending, Version: 1,
		AmountCny: "500.00", Item: "软件服务费", InvoiceType: "normal",
		BuyerName: "Acme", Email: "billing@acme.example",
	}
	require.NoError(t, db.Create(&invoice).Error)

	router := gin.New()
	router.Use(func(c *gin.Context) {
		id, _ := strconv.Atoi(c.GetHeader("X-Test-User"))
		c.Set("id", id)
	})
	router.POST("/admin/invoices/:id/review", AdminReviewInvoice)

	body := `{"action":"issued","file_url":"https://files.example.com/inv-1.pdf","expected_version":1}`
	req := httptest.NewRequest("POST", "/admin/invoices/"+strconv.Itoa(invoice.Id)+"/review", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Test-User", strconv.Itoa(admin.Id))
	out := httptest.NewRecorder()
	router.ServeHTTP(out, req)
	require.Equal(t, 200, out.Code, out.Body.String())

	var note model.UserNotification
	require.NoError(t, db.Where(
		"user_id = ? AND type = ?", alice.Id, dto.NotifyTypeInvoiceIssued,
	).Take(&note).Error)
	assert.Contains(t, note.Content, "inv-1.pdf")
}
