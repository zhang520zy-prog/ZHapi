package controller

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// TestRefundRequestHTTPFlow 覆盖：理由必填（400）、权限矩阵（payment.read /
// payment.review 各自 403→200）、审批流转与用户站内通知落库。
func TestRefundRequestHTTPFlow(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	previousDB, previousLog, previousRedis := model.DB, model.LOG_DB, common.RedisEnabled
	model.DB, model.LOG_DB, common.RedisEnabled = db, db, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.RedisEnabled = previousDB, previousLog, previousRedis
		_ = sqlDB.Close()
	})
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.TopUp{}, &model.Log{}, &model.RefundRequest{},
		&model.UserNotification{}, &model.CasbinRule{}, &model.AuthzRole{},
		&model.PaymentReceipt{}, &model.CommissionRecord{}))
	require.NoError(t, authz.Init(db))

	// 到账额度 = Money(90) × QuotaPerUnit = 45,000,000；余额覆盖整单
	buyer := model.User{Username: "buyer", AffCode: "RF-B1", Role: common.RoleCommonUser, Quota: 100_000_000}
	require.NoError(t, db.Create(&buyer).Error)
	admin := model.User{Username: "pay-admin", AffCode: "RF-A1", Role: common.RoleAdminUser}
	require.NoError(t, db.Create(&admin).Error)
	topUp := model.TopUp{
		UserId: buyer.Id, Amount: 100, Money: 90, TradeNo: "rf-trade-1",
		PaymentProvider: model.PaymentProviderStripe, PaymentMethod: model.PaymentMethodStripe,
		Status: common.TopUpStatusSuccess, CreateTime: common.GetTimestamp(),
		CreditedMoney: decimal.NewFromFloat(90), FeeMoney: decimal.NewFromFloat(1.5), Currency: "CNY",
	}
	require.NoError(t, db.Create(&topUp).Error)

	router := gin.New()
	router.POST("/user/refunds", func(c *gin.Context) { c.Set("id", buyer.Id) }, CreateRefundRequest)
	router.GET("/user/refunds", func(c *gin.Context) { c.Set("id", buyer.Id) }, ListMyRefundRequests)
	router.GET("/user/refunds/quote", func(c *gin.Context) { c.Set("id", buyer.Id) }, GetRefundQuote)
	adminRouter := gin.New()
	adminRouter.Use(func(c *gin.Context) { c.Set("id", admin.Id); c.Set("role", common.RoleAdminUser) })
	adminRouter.GET("/refund/admin/requests", middleware.RequirePermission(authz.PaymentRead), AdminListRefundRequests)
	adminRouter.POST("/refund/admin/requests/:id/review", middleware.RequirePermission(authz.PaymentReview), AdminReviewRefundRequest)
	call := func(r *gin.Engine, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		out := httptest.NewRecorder()
		r.ServeHTTP(out, req)
		return out
	}

	// 理由必填：空理由与缺字段都拒绝
	assert.Equal(t, 400, call(router, "POST", "/user/refunds", `{"top_up_id":1,"reason":"  ","amount":"1"}`).Code)
	assert.Equal(t, 400, call(router, "POST", "/user/refunds", `{}`).Code)
	assert.Equal(t, 400, call(router, "POST", "/user/refunds", `{"top_up_id":999,"reason":"x","amount":"1"}`).Code)
	assert.Equal(t, 400, call(router, "POST", "/user/refunds", fmt.Sprintf(`{"top_up_id":%d,"reason":"x","amount":"abc"}`, topUp.Id)).Code)
	assert.Equal(t, 400, call(router, "POST", "/user/refunds", fmt.Sprintf(`{"top_up_id":%d,"reason":"x","amount":"9999"}`, topUp.Id)).Code)

	// 申请页预览：可退上限=实付（余额充足）
	quote := call(router, "GET", fmt.Sprintf("/user/refunds/quote?top_up_id=%d", topUp.Id), "")
	require.Equal(t, 200, quote.Code, quote.Body.String())
	assert.Contains(t, quote.Body.String(), `"refundable_money":"91.50"`)

	created := call(router, "POST", "/user/refunds", fmt.Sprintf(`{"top_up_id":%d,"reason":"充值错了需要退回","amount":"45.00"}`, topUp.Id))
	require.Equal(t, 200, created.Code, created.Body.String())
	assert.Contains(t, created.Body.String(), `"discount_money"`)
	assert.Contains(t, created.Body.String(), `"request_money":"45.00"`)

	listed := call(router, "GET", "/user/refunds", "")
	require.Equal(t, 200, listed.Code)
	assert.Contains(t, listed.Body.String(), `"status":"pending"`)

	// 权限矩阵：无 payment.read → 403；授予 read 后可见但复核仍 403
	assert.Equal(t, 403, call(adminRouter, "GET", "/refund/admin/requests", "").Code)
	require.NoError(t, authz.SetUserPermissions(admin.Id, authz.PermissionsMap{authz.ResourcePayment: {"read": true}}))
	adminList := call(adminRouter, "GET", "/refund/admin/requests?status=pending", "")
	require.Equal(t, 200, adminList.Code)
	assert.Contains(t, adminList.Body.String(), `"paid_money":"91.50"`)
	assert.Equal(t, 403, call(adminRouter, "POST", "/refund/admin/requests/1/review", `{"action":"approve","expected_version":1}`).Code)

	// 授予 review：驳回必须备注，通过成功，用户收到站内通知
	require.NoError(t, authz.SetUserPermissions(admin.Id, authz.PermissionsMap{authz.ResourcePayment: {"read": true, "review": true}}))
	assert.Equal(t, 400, call(adminRouter, "POST", "/refund/admin/requests/1/review", `{"action":"reject","note":" ","expected_version":1}`).Code)
	reviewed := call(adminRouter, "POST", "/refund/admin/requests/1/review", `{"action":"approve","note":"人工退款已安排","expected_version":1}`)
	require.Equal(t, 200, reviewed.Code, reviewed.Body.String())
	assert.Contains(t, reviewed.Body.String(), `"status":"approved"`)

	var notice model.UserNotification
	require.NoError(t, db.Where("user_id = ? AND type = ?", buyer.Id, "refund_result").Take(&notice).Error)
	assert.Contains(t, notice.Title, "已通过")
}
