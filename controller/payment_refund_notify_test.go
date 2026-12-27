package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestPaymentRefundNotifiesReviewAdmins 退款/拒付事件通知所有有 payment.review
// 权限的管理员；无该权限的管理员与普通用户不收到。
func TestPaymentRefundNotifiesReviewAdmins(t *testing.T) {
	prevMaster, prevRedis := common.IsMasterNode, common.RedisEnabled
	t.Cleanup(func() { common.IsMasterNode, common.RedisEnabled = prevMaster, prevRedis })
	common.IsMasterNode, common.RedisEnabled = true, false

	db, _ := newAuditTestDatabase(t, "sqlite", "")
	oldDB, oldLogDB := model.DB, model.LOG_DB
	model.DB, model.LOG_DB = db, db
	t.Cleanup(func() { model.DB, model.LOG_DB = oldDB, oldLogDB })
	require.NoError(t, db.AutoMigrate(
		&model.User{}, &model.Option{}, &model.UserNotification{},
		&model.CasbinRule{}, &model.AuthzRole{}, &model.PaymentEvent{},
	))
	require.NoError(t, authz.Init(db))

	reviewer := model.User{Username: "pay-rev", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AffCode: "pay-rev"}
	watcher := model.User{Username: "pay-watch", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AffCode: "pay-watch"}
	require.NoError(t, db.Create(&reviewer).Error)
	require.NoError(t, db.Create(&watcher).Error)

	// payment.* 无管理员基线：显式授予 reviewer 复核权限，watcher 只读。
	require.NoError(t, authz.SetUserPermissions(reviewer.Id, authz.PermissionsMap{
		authz.ResourcePayment: {"read": true, "review": true},
	}))
	require.NoError(t, authz.SetUserPermissions(watcher.Id, authz.PermissionsMap{
		authz.ResourcePayment: {"read": true, "review": false},
	}))
	require.True(t, authz.Can(reviewer.Id, common.RoleAdminUser, authz.PaymentReview))
	require.False(t, authz.Can(watcher.Id, common.RoleAdminUser, authz.PaymentReview))

	service.NotifyPaymentReviewAdmins("新的退款事件 #7", "Stripe 退款回调（charge ch_1，退款 1.00 USD / 实收 2.00 USD），待复核。")

	var note model.UserNotification
	require.NoError(t, db.Where("user_id = ? AND type = ?", reviewer.Id, dto.NotifyTypePaymentRefund).Take(&note).Error)
	assert.Contains(t, note.Content, "退款")

	var others int64
	db.Model(&model.UserNotification{}).Where("user_id = ?", watcher.Id).Count(&others)
	assert.Zero(t, others)
}

// TestPaymentEventExistsDedupGate webhook 通知的去重闸：同一事件重放时
// PaymentEventExists 已返回 true，控制器据此跳过重复通知。
func TestPaymentEventExistsDedupGate(t *testing.T) {
	db, _ := newAuditTestDatabase(t, "sqlite", "")
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = oldDB })
	require.NoError(t, db.AutoMigrate(&model.PaymentEvent{}))

	exists, err := model.PaymentEventExists(model.PaymentProviderStripe, "evt_dup_gate")
	require.NoError(t, err)
	assert.False(t, exists)

	input := model.PaymentEventInput{
		Provider: model.PaymentProviderStripe, EventID: "evt_dup_gate",
		EventType: "charge.refunded", PaymentIntent: "pi_1", PaidMinor: 200,
		RefundedMinor: 100, Currency: "usd",
	}
	_, err = model.RecordPaymentEvent(input)
	require.NoError(t, err)

	exists, err = model.PaymentEventExists(model.PaymentProviderStripe, "evt_dup_gate")
	require.NoError(t, err)
	assert.True(t, exists)

	// 空参数直接返回 false，不查库。
	exists, err = model.PaymentEventExists("", "")
	require.NoError(t, err)
	assert.False(t, exists)
}
