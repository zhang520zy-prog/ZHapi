package model

import (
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
	require.NoError(t, db.AutoMigrate(&User{}, &TopUp{}, &RefundRequest{}))
	return db
}

func seedRefundTopUp(t *testing.T, db *gorm.DB, userId int, amount int64, money float64, status string) TopUp {
	topUp := TopUp{
		UserId:        userId,
		Amount:        amount,
		Money:         money,
		TradeNo:       "trade-refund-" + status,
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
	user := User{Username: "refund-user", AffCode: "AFF-R1"}
	require.NoError(t, db.Create(&user).Error)
	other := User{Username: "other-user", AffCode: "AFF-R2"}
	require.NoError(t, db.Create(&other).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 90, common.TopUpStatusSuccess)
	pending := seedRefundTopUp(t, db, user.Id, 50, 50, common.TopUpStatusPending)

	_, err := CreateRefundRequest(user.Id, topUp.Id, "   ")
	assert.ErrorIs(t, err, ErrRefundReasonRequired, "empty reason must be rejected")
	_, err = CreateRefundRequest(user.Id, topUp.Id, string(make([]byte, refundReasonMaxRunes+1)))
	assert.ErrorIs(t, err, ErrRefundReasonRequired, "over-length reason must be rejected")
	_, err = CreateRefundRequest(other.Id, topUp.Id, "not mine")
	assert.ErrorIs(t, err, ErrRefundNotRefundable, "another user's order must be rejected")
	_, err = CreateRefundRequest(user.Id, 99999, "missing order")
	assert.ErrorIs(t, err, ErrRefundNotRefundable)
	_, err = CreateRefundRequest(user.Id, pending.Id, "unpaid order")
	assert.ErrorIs(t, err, ErrRefundNotRefundable, "non-success order must be rejected")

	req, err := CreateRefundRequest(user.Id, topUp.Id, "多充了，需要退回")
	require.NoError(t, err)
	assert.Equal(t, RefundStatusPending, req.Status)
	assert.Equal(t, topUp.TradeNo, req.TradeNo)
	assert.Equal(t, "91.50", req.PaidMoney.StringFixed(2), "paid = credited + fee")
	assert.Equal(t, "90.00", req.Money.StringFixed(2))
	assert.True(t, req.DiscountMoney.IsZero(), "no discount configured")

	_, err = CreateRefundRequest(user.Id, topUp.Id, "again")
	assert.ErrorIs(t, err, ErrRefundDuplicate, "pending request blocks a second one")
}

func TestCreateRefundRequestDiscountSnapshot(t *testing.T) {
	db := setupRefundRequestDB(t)
	setting := operation_setting.GetPaymentSetting()
	setting.AmountDiscount[100] = 0.9
	t.Cleanup(func() { delete(setting.AmountDiscount, 100) })

	user := User{Username: "discount-user"}
	require.NoError(t, db.Create(&user).Error)
	// 面额 ¥100 打 9 折：实收本金 ¥90，优惠 ¥10
	topUp := seedRefundTopUp(t, db, user.Id, 100, 90, common.TopUpStatusSuccess)
	req, err := CreateRefundRequest(user.Id, topUp.Id, "测试折扣单退款")
	require.NoError(t, err)
	assert.Equal(t, "10.00", req.DiscountMoney.StringFixed(2), "discount = 90/0.9 - 90 = 10")
	assert.Equal(t, "91.50", req.PaidMoney.StringFixed(2))
}

func TestReviewRefundRequest(t *testing.T) {
	db := setupRefundRequestDB(t)
	user := User{Username: "review-user"}
	require.NoError(t, db.Create(&user).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 100, common.TopUpStatusSuccess)
	req, err := CreateRefundRequest(user.Id, topUp.Id, "reason")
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

	_, err = ReviewRefundRequest(req.Id, 7, RefundStatusRejected, "too late", reviewed.Version+1)
	assert.ErrorIs(t, err, ErrRefundStatus, "approved request is no longer reviewable")

	_, err = CreateRefundRequest(user.Id, topUp.Id, "retry after approval")
	assert.ErrorIs(t, err, ErrRefundDuplicate, "approved request still blocks a new application")
}

func TestRefundReapplyAfterRejection(t *testing.T) {
	db := setupRefundRequestDB(t)
	user := User{Username: "reapply-user"}
	require.NoError(t, db.Create(&user).Error)
	topUp := seedRefundTopUp(t, db, user.Id, 100, 100, common.TopUpStatusSuccess)

	req, err := CreateRefundRequest(user.Id, topUp.Id, "first try")
	require.NoError(t, err)
	_, err = ReviewRefundRequest(req.Id, 7, RefundStatusRejected, "理由不充分", req.Version)
	require.NoError(t, err)

	retry, err := CreateRefundRequest(user.Id, topUp.Id, "补充说明后重新申请")
	require.NoError(t, err, "rejected request must not block re-applying")
	assert.Equal(t, RefundStatusPending, retry.Status)
}
