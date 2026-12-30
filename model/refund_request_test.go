package model

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/glebarez/sqlite"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func setupRefundRequestDB(t *testing.T) *gorm.DB {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	previousDB, previousLog, previousRedis := DB, LOG_DB, common.RedisEnabled
	DB, LOG_DB, common.RedisEnabled = db, db, false
	t.Cleanup(func() {
		DB, LOG_DB, common.RedisEnabled = previousDB, previousLog, previousRedis
		_ = sqlDB.Close()
	})
	require.NoError(t, db.AutoMigrate(&User{}, &TopUp{}, &RefundRequest{}, &PaymentReceipt{}, &CommissionRecord{}))
	return db
}

func seedRefundTopUp(t *testing.T, db *gorm.DB, userId int, amount int64, money float64, status string) TopUp {
	topUp := TopUp{
		UserId:        userId,
		Amount:        amount,
		Money:         money,
		TradeNo:       fmt.Sprintf("trade-refund-%s-%d-%d", status, userId, amount),
		PaymentMethod: PaymentMethodStripe,
		Status:        status,
		CreateTime:    common.GetTimestamp(),
		CreditedMoney: decimal.NewFromFloat(money),
		FeeMoney:      decimal.NewFromFloat(1.5),
		Currency:      "CNY",
	}
	require.NoError(t, db.Create(&topUp).Error)
	return topUp
}

func TestCreateRefundRequestValidation(t *testing.T) {
	db := setupRefundRequestDB(t)
	// 该单到账额度 = Amount(100) × QuotaPerUnit(500000) = 50,000,000
	user := User{Username: "refund-user", AffCode: "AFF-R1", Quota: 100_000_000}
	require.NoError(t, db.Create(&user).Error)
	other := User{Username: "other-user", AffCode: "AFF-R2", Quota: 100_000_000}
	require.NoError(t, db.Create(&other).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 90, common.TopUpStatusSuccess)
	pending := seedRefundTopUp(t, db, user.Id, 50, 50, common.TopUpStatusPending)

	_, err := CreateRefundRequest(user.Id, topUp.Id, "   ", decimal.NewFromFloat(91.5), "", "")
	assert.ErrorIs(t, err, ErrRefundReasonRequired, "empty reason must be rejected")
	_, err = CreateRefundRequest(user.Id, topUp.Id, string(make([]byte, refundReasonMaxRunes+1)), decimal.NewFromFloat(91.5), "", "")
	assert.ErrorIs(t, err, ErrRefundReasonRequired, "over-length reason must be rejected")
	_, err = CreateRefundRequest(other.Id, topUp.Id, "not mine", decimal.NewFromFloat(1), "", "")
	assert.ErrorIs(t, err, ErrRefundNotRefundable, "another user's order must be rejected")
	_, err = CreateRefundRequest(user.Id, 99999, "missing order", decimal.NewFromFloat(1), "", "")
	assert.ErrorIs(t, err, ErrRefundNotRefundable)
	_, err = CreateRefundRequest(user.Id, pending.Id, "unpaid order", decimal.NewFromFloat(1), "", "")
	assert.ErrorIs(t, err, ErrRefundNotRefundable, "non-success order must be rejected")

	_, err = CreateRefundRequest(user.Id, topUp.Id, "zero amount", decimal.Zero, "", "")
	assert.ErrorIs(t, err, ErrRefundAmountInvalid, "zero amount must be rejected")
	_, err = CreateRefundRequest(user.Id, topUp.Id, "negative", decimal.NewFromFloat(-5), "", "")
	assert.ErrorIs(t, err, ErrRefundAmountInvalid, "negative amount must be rejected")
	_, err = CreateRefundRequest(user.Id, topUp.Id, "too precise", decimal.NewFromFloat(10.555), "", "")
	assert.ErrorIs(t, err, ErrRefundAmountInvalid, "more than two decimals must be rejected")
	_, err = CreateRefundRequest(user.Id, topUp.Id, "over paid", decimal.NewFromFloat(91.51), "", "")
	assert.ErrorIs(t, err, ErrRefundExceedsBalance, "amount above refundable cap must be rejected")

	req, err := CreateRefundRequest(user.Id, topUp.Id, "多充了，需要退回", decimal.NewFromFloat(91.5), "", "")
	require.NoError(t, err)
	assert.Equal(t, RefundStatusPending, req.Status)
	assert.Equal(t, topUp.TradeNo, req.TradeNo)
	assert.Equal(t, "91.50", req.PaidMoney.StringFixed(2), "paid = credited + fee")
	assert.Equal(t, "91.50", req.RequestMoney.StringFixed(2))
	assert.Equal(t, "91.50", req.RefundableMoney.StringFixed(2), "balance covers the full paid amount")
	assert.Equal(t, "90.00", req.Money.StringFixed(2))
	assert.True(t, req.DiscountMoney.IsZero(), "no discount configured")

	_, err = CreateRefundRequest(user.Id, topUp.Id, "again", decimal.NewFromFloat(10), "", "")
	assert.ErrorIs(t, err, ErrRefundDuplicate, "pending request blocks a second one")
}

// TestCreateRefundRequestBalanceCap 可退上限随余额折算：余额只剩一半时最多退
// 实付的一半；余额清零后申请被整体拒绝。
func TestCreateRefundRequestBalanceCap(t *testing.T) {
	db := setupRefundRequestDB(t)
	// 到账额度 50,000,000，余额减半 → 可退 = 91.50 × 0.5 = 45.75
	half := User{Username: "half-balance", AffCode: "AFF-H1", Quota: 25_000_000}
	require.NoError(t, db.Create(&half).Error)
	topUp := seedRefundTopUp(t, db, half.Id, 100, 90, common.TopUpStatusSuccess)

	quote, err := GetRefundQuote(half.Id, topUp.Id)
	require.NoError(t, err)
	assert.Equal(t, "45.75", quote.RefundableMoney.StringFixed(2))
	assert.Equal(t, "91.50", quote.PaidMoney.StringFixed(2))

	_, err = CreateRefundRequest(half.Id, topUp.Id, "超出可退", decimal.NewFromFloat(50), "", "")
	assert.ErrorIs(t, err, ErrRefundExceedsBalance)
	req, err := CreateRefundRequest(half.Id, topUp.Id, "退一半", decimal.NewFromFloat(45.75), "", "")
	require.NoError(t, err)
	assert.Equal(t, "45.75", req.RequestMoney.StringFixed(2))
	assert.Equal(t, "45.75", req.RefundableMoney.StringFixed(2))

	empty := User{Username: "empty-balance", AffCode: "AFF-E1", Quota: 0}
	require.NoError(t, db.Create(&empty).Error)
	topUp2 := seedRefundTopUp(t, db, empty.Id, 100, 90, common.TopUpStatusSuccess)
	_, err = CreateRefundRequest(empty.Id, topUp2.Id, "余额为零", decimal.NewFromFloat(1), "", "")
	assert.ErrorIs(t, err, ErrRefundNoBalance, "zero balance leaves nothing refundable")
}

// TestTopUpPaidMoneyLegacyFallback 本金快照缺失但有手续费的订单：
// 实付必须按订单金额兜底，而不是把手续费当全部实付。
func TestTopUpPaidMoneyLegacyFallback(t *testing.T) {
	topUp := TopUp{Money: 182, CreditedMoney: decimal.Zero, FeeMoney: decimal.NewFromFloat(3)}
	assert.Equal(t, "182.00", topUpPaidMoney(&topUp).StringFixed(2), "missing principal snapshot must fall back to order money")
	topUp.CreditedMoney = decimal.NewFromFloat(180)
	assert.Equal(t, "183.00", topUpPaidMoney(&topUp).StringFixed(2), "present snapshot sums principal + fee")
}

func TestCreateRefundRequestDiscountSnapshot(t *testing.T) {
	db := setupRefundRequestDB(t)
	setting := operation_setting.GetPaymentSetting()
	setting.AmountDiscount[100] = 0.9
	t.Cleanup(func() { delete(setting.AmountDiscount, 100) })

	user := User{Username: "discount-user", Quota: 100_000_000}
	require.NoError(t, db.Create(&user).Error)
	// 面额 ¥100 打 9 折：实收本金 ¥90，优惠 ¥10
	topUp := seedRefundTopUp(t, db, user.Id, 100, 90, common.TopUpStatusSuccess)
	req, err := CreateRefundRequest(user.Id, topUp.Id, "测试折扣单退款", decimal.NewFromFloat(91.5), "", "")
	require.NoError(t, err)
	assert.Equal(t, "10.00", req.DiscountMoney.StringFixed(2), "discount = 90/0.9 - 90 = 10")
	assert.Equal(t, "91.50", req.PaidMoney.StringFixed(2))
}

func TestReviewRefundRequest(t *testing.T) {
	db := setupRefundRequestDB(t)
	user := User{Username: "review-user", Quota: 100_000_000}
	require.NoError(t, db.Create(&user).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 100, common.TopUpStatusSuccess)
	req, err := CreateRefundRequest(user.Id, topUp.Id, "reason", decimal.NewFromFloat(101.5), "", "")
	require.NoError(t, err)

	_, err = ReviewRefundRequest(req.Id, 1, "bogus", "", req.Version)
	assert.ErrorIs(t, err, ErrRefundReviewInput)
	_, err = ReviewRefundRequest(req.Id, 1, RefundStatusRejected, "  ", req.Version)
	assert.ErrorIs(t, err, ErrRefundReviewInput, "reject requires a note")
	_, err = ReviewRefundRequest(req.Id, 1, RefundStatusApproved, "", req.Version+9)
	assert.ErrorIs(t, err, ErrRefundVersion, "stale version must conflict")
	_, err = ReviewRefundRequest(99999, 1, RefundStatusApproved, "", 1)
	assert.ErrorIs(t, err, ErrRefundNotFound)

	reviewed, err := ReviewRefundRequest(req.Id, 7, RefundStatusApproved, "", req.Version)
	require.NoError(t, err)
	assert.Equal(t, RefundStatusApproved, reviewed.Status)
	assert.Equal(t, 7, reviewed.ReviewerId)
	assert.NotZero(t, reviewed.ReviewedAt)
	// 审批通过即按申请金额比例冲正额度：100×500000 × 101.5/101.5 = 50,000,000
	var after User
	require.NoError(t, db.Select("quota").Take(&after, user.Id).Error)
	assert.Equal(t, 50_000_000, after.Quota)
	assert.Equal(t, 50_000_000, reviewed.ReversedQuota)

	_, err = ReviewRefundRequest(req.Id, 7, RefundStatusRejected, "too late", reviewed.Version+1)
	assert.ErrorIs(t, err, ErrRefundStatus, "approved request is no longer reviewable")

	_, err = CreateRefundRequest(user.Id, topUp.Id, "retry after approval", decimal.NewFromFloat(1), "", "")
	assert.ErrorIs(t, err, ErrRefundDuplicate, "approved request still blocks a new application")
}

// TestReviewRefundRequestInsufficientQuota 用户在申请后花掉余额：审批时额度
// 不足以覆盖申请金额，整个审批回滚（含状态），管理员需驳回或人工处理。
func TestReviewRefundRequestInsufficientQuota(t *testing.T) {
	db := setupRefundRequestDB(t)
	user := User{Username: "spent-user", Quota: 50_000_000}
	require.NoError(t, db.Create(&user).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 100, common.TopUpStatusSuccess)
	req, err := CreateRefundRequest(user.Id, topUp.Id, "reason", decimal.NewFromFloat(101.5), "", "")
	require.NoError(t, err)

	require.NoError(t, db.Model(&User{}).Where("id = ?", user.Id).Update("quota", 10).Error)
	_, err = ReviewRefundRequest(req.Id, 7, RefundStatusApproved, "", req.Version)
	assert.ErrorIs(t, err, ErrRefundInsufficientQuota)

	var reloaded RefundRequest
	require.NoError(t, db.Take(&reloaded, req.Id).Error)
	assert.Equal(t, RefundStatusPending, reloaded.Status, "failed approval must roll back status")
	var after User
	require.NoError(t, db.Select("quota").Take(&after, user.Id).Error)
	assert.Equal(t, 10, after.Quota, "failed approval must not debit quota")
}

// TestReviewRefundRequestChannelAlreadyRefunded 渠道侧（Stripe）已退款过的订单：
// webhook 已按累计口径冲正过额度，此时再批准申请会叠加成双扣——必须拒绝。
func TestReviewRefundRequestChannelAlreadyRefunded(t *testing.T) {
	db := setupRefundRequestDB(t)
	user := User{Username: "chan-user", Quota: 100_000_000}
	require.NoError(t, db.Create(&user).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 100, common.TopUpStatusSuccess)
	req, err := CreateRefundRequest(user.Id, topUp.Id, "reason", decimal.NewFromFloat(101.5), "", "")
	require.NoError(t, err)
	receipt := PaymentReceipt{
		TransactionKey: "rk-1", Provider: PaymentProviderStripe, PaymentIntent: "pi_1",
		UserID: user.Id, TopUpID: topUp.Id, PaidMinor: 10150, RefundedMinor: 5050,
		Currency: "CNY", CreditedQuota: 50_000_000, ReversedQuota: 25_000_000, Version: 1,
	}
	require.NoError(t, db.Create(&receipt).Error)

	_, err = ReviewRefundRequest(req.Id, 7, RefundStatusApproved, "", req.Version)
	assert.ErrorIs(t, err, ErrRefundChannelRefunded, "channel refund already applied must block approval")
	var reloaded RefundRequest
	require.NoError(t, db.Take(&reloaded, req.Id).Error)
	assert.Equal(t, RefundStatusPending, reloaded.Status)
}

// TestReviewRefundRequestReceiptSync 批准时同步累加收据 reversed_quota，
// 后续渠道回调按累计口径只对差额补冲。
func TestReviewRefundRequestReceiptSync(t *testing.T) {
	db := setupRefundRequestDB(t)
	user := User{Username: "sync-user", Quota: 100_000_000}
	require.NoError(t, db.Create(&user).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 100, common.TopUpStatusSuccess)
	req, err := CreateRefundRequest(user.Id, topUp.Id, "reason", decimal.NewFromFloat(50.75), "", "")
	require.NoError(t, err)
	receipt := PaymentReceipt{
		TransactionKey: "rk-2", Provider: PaymentProviderStripe, PaymentIntent: "pi_2",
		UserID: user.Id, TopUpID: topUp.Id, PaidMinor: 10150, Currency: "CNY",
		CreditedQuota: 50_000_000, Version: 1,
	}
	require.NoError(t, db.Create(&receipt).Error)

	reviewed, err := ReviewRefundRequest(req.Id, 7, RefundStatusApproved, "", req.Version)
	require.NoError(t, err)
	// delta = 50,000,000 × 50.75/101.50 = 25,000,000
	assert.Equal(t, 25_000_000, reviewed.ReversedQuota)
	var synced PaymentReceipt
	require.NoError(t, db.Take(&synced, receipt.ID).Error)
	assert.Equal(t, 25_000_000, synced.ReversedQuota, "receipt must carry the cumulative reversed quota")
}

func TestRefundReapplyAfterRejection(t *testing.T) {
	db := setupRefundRequestDB(t)
	user := User{Username: "reapply-user", Quota: 100_000_000}
	require.NoError(t, db.Create(&user).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 100, common.TopUpStatusSuccess)

	req, err := CreateRefundRequest(user.Id, topUp.Id, "first try", decimal.NewFromFloat(101.5), "", "")
	require.NoError(t, err)
	_, err = ReviewRefundRequest(req.Id, 7, RefundStatusRejected, "理由不充分", req.Version)
	require.NoError(t, err)

	retry, err := CreateRefundRequest(user.Id, topUp.Id, "补充说明后重新申请", decimal.NewFromFloat(101.5), "", "")
	require.NoError(t, err, "rejected request must not block re-applying")
	assert.Equal(t, RefundStatusPending, retry.Status)
}
