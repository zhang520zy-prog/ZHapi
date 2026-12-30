package model

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// RefundRequest 用户对已成功充值单发起的退款申请。审批只改变申请状态
// （运营到支付渠道后台人工退款）；实际资金退款仍走渠道回调——Stripe 的
// charge.refunded 经 ApplyVerifiedPaymentAdjustment 按实付金额比例冲正额度，
// 优惠/折扣部分随实付一并追回，用户无法既享优惠又保余额。

const (
	RefundStatusPending  = "pending"
	RefundStatusApproved = "approved"
	RefundStatusRejected = "rejected"
)

const refundReasonMaxRunes = 500

var (
	ErrRefundReasonRequired  = errors.New("refund reason is required")
	ErrRefundNotRefundable   = errors.New("top up is not refundable")
	ErrRefundDuplicate       = errors.New("a refund request for this top up is already pending")
	ErrRefundNotFound        = errors.New("refund request not found")
	ErrRefundStatus          = errors.New("refund request is not in a reviewable status")
	ErrRefundVersion         = errors.New("refund request version conflict")
	ErrRefundReviewInput     = errors.New("invalid refund review input")
	ErrRefundNoBalance       = errors.New("no refundable balance")
	ErrRefundAmountInvalid   = errors.New("invalid refund amount")
	ErrRefundExceedsBalance  = errors.New("refund amount exceeds refundable balance")
)

type RefundRequest struct {
	Id         int    `json:"id" gorm:"primaryKey"`
	UserId     int    `json:"user_id" gorm:"index"`
	TopUpId    int    `json:"top_up_id" gorm:"index"`
	TradeNo    string `json:"trade_no" gorm:"type:varchar(255);index"`
	Reason     string `json:"reason" gorm:"type:text"`
	Status     string `json:"status" gorm:"type:varchar(16);index"`
	ReviewNote string `json:"review_note" gorm:"type:varchar(512)"`
	ReviewerId int    `json:"reviewer_id"`
	ReviewedAt int64  `json:"reviewed_at" gorm:"type:bigint"`

	// 申请时财务快照（审计用）：Amount 为充值面额；Money 为优惠后应付本金；
	// PaidMoney 为实付合计（本金+手续费）；DiscountMoney 为面额优惠差额；
	// CreditedQuota 为到账额度。RequestMoney 为用户申请的退款金额，
	// RefundableMoney 为申请时算出的可退上限（余额折算、优惠已扣除）。
	Amount          int64           `json:"amount"`
	Money           decimal.Decimal `json:"-" gorm:"type:decimal(18,2);not null;default:0.00"`
	FeeMoney        decimal.Decimal `json:"-" gorm:"type:decimal(18,2);not null;default:0.00"`
	PaidMoney       decimal.Decimal `json:"-" gorm:"type:decimal(18,2);not null;default:0.00"`
	DiscountMoney   decimal.Decimal `json:"-" gorm:"type:decimal(18,2);not null;default:0.00"`
	RequestMoney    decimal.Decimal `json:"-" gorm:"type:decimal(18,2);not null;default:0.00"`
	RefundableMoney decimal.Decimal `json:"-" gorm:"type:decimal(18,2);not null;default:0.00"`
	CreditedQuota   int             `json:"credited_quota"`
	Currency        string          `json:"currency" gorm:"type:varchar(8);not null;default:''"`

	Version   int   `json:"version" gorm:"default:1"`
	CreatedAt int64 `json:"created_at" gorm:"type:bigint"`
	UpdatedAt int64 `json:"updated_at" gorm:"type:bigint"`
}

// MarshalJSON 金额快照以字符串（两位小数）返回前端，与 TopUp 一致。
func (r RefundRequest) MarshalJSON() ([]byte, error) {
	type Alias RefundRequest
	return common.Marshal(struct {
		Alias
		Money           string `json:"money"`
		FeeMoney        string `json:"fee_money"`
		PaidMoney       string `json:"paid_money"`
		DiscountMoney   string `json:"discount_money"`
		RequestMoney    string `json:"request_money"`
		RefundableMoney string `json:"refundable_money"`
	}{
		Alias:           Alias(r),
		Money:           r.Money.StringFixed(2),
		FeeMoney:        r.FeeMoney.StringFixed(2),
		PaidMoney:       r.PaidMoney.StringFixed(2),
		DiscountMoney:   r.DiscountMoney.StringFixed(2),
		RequestMoney:    r.RequestMoney.StringFixed(2),
		RefundableMoney: r.RefundableMoney.StringFixed(2),
	})
}

func (r *RefundRequest) BeforeCreate(*gorm.DB) error {
	now := common.GetTimestamp()
	if r.CreatedAt == 0 {
		r.CreatedAt = now
	}
	if r.UpdatedAt == 0 {
		r.UpdatedAt = now
	}
	if r.Version == 0 {
		r.Version = 1
	}
	return nil
}

// topUpDiscountMoney 估算该单享有的面额优惠：Money 已是折扣后本金，
// 折扣前金额 = Money / rate，优惠 = 折扣前 − 折扣后。rate 取自当前
// AmountDiscount 配置（下单后配置可能已改，仅供管理员参考）。
func topUpDiscountMoney(topUp *TopUp) decimal.Decimal {
	rate, ok := operation_setting.GetPaymentSetting().AmountDiscount[int(topUp.Amount)]
	if !ok || rate <= 0 || rate >= 1 {
		return decimal.Zero
	}
	money := decimal.NewFromFloat(topUp.Money)
	before := money.Div(decimal.NewFromFloat(rate))
	return before.Sub(money).Round(2)
}

// topUpPaidMoney 该单实付：本金+手续费；老订单没有手续费快照时按订单金额计。
func topUpPaidMoney(topUp *TopUp) decimal.Decimal {
	paid := topUp.CreditedMoney.Add(topUp.FeeMoney)
	if paid.IsZero() {
		return decimal.NewFromFloat(topUp.Money)
	}
	return paid
}

// refundableMoney 可退上限 = 实付 × min(1, 当前余额额度/该单到账额度)。
// 余额不足按比例折算；上限永远不超过实付，优惠部分天然被扣除——
// 用户退到手的钱不可能超过实际支付的钱。
func refundableMoney(topUp *TopUp, paid decimal.Decimal, userQuota int) decimal.Decimal {
	creditedQuota, err := topUpCreditedQuota(topUp)
	if err != nil || creditedQuota <= 0 || userQuota <= 0 {
		return decimal.Zero
	}
	if userQuota >= creditedQuota {
		return paid
	}
	refundable := paid.
		Mul(decimal.NewFromInt(int64(userQuota))).
		Div(decimal.NewFromInt(int64(creditedQuota))).
		Round(2)
	return decimal.Min(refundable, paid)
}

// refundableContext CreateRefundRequest 与 GetRefundQuote 共用的订单+余额上下文。
type refundableContext struct {
	topUp      TopUp
	paid       decimal.Decimal
	refundable decimal.Decimal
}

func loadRefundableContext(db *gorm.DB, userId int, topUpId int) (*refundableContext, error) {
	var topUp TopUp
	if err := db.Where("id = ? AND user_id = ?", topUpId, userId).Take(&topUp).Error; err != nil {
		return nil, ErrRefundNotRefundable
	}
	if topUp.Status != common.TopUpStatusSuccess {
		return nil, ErrRefundNotRefundable
	}
	var user User
	if err := db.Select("quota").Take(&user, userId).Error; err != nil {
		return nil, err
	}
	paid := topUpPaidMoney(&topUp)
	return &refundableContext{
		topUp:      topUp,
		paid:       paid,
		refundable: refundableMoney(&topUp, paid, user.Quota),
	}, nil
}

// RefundQuote 申请页预览：当前余额折算出的可退金额与参考快照。
type RefundQuote struct {
	PaidMoney       decimal.Decimal
	DiscountMoney   decimal.Decimal
	RefundableMoney decimal.Decimal
	Currency        string
}

func (q RefundQuote) MarshalJSON() ([]byte, error) {
	return common.Marshal(struct {
		PaidMoney       string `json:"paid_money"`
		DiscountMoney   string `json:"discount_money"`
		RefundableMoney string `json:"refundable_money"`
		Currency        string `json:"currency"`
	}{
		PaidMoney:       q.PaidMoney.StringFixed(2),
		DiscountMoney:   q.DiscountMoney.StringFixed(2),
		RefundableMoney: q.RefundableMoney.StringFixed(2),
		Currency:        q.Currency,
	})
}

// GetRefundQuote 计算用户对该单当前的可退金额（余额折算，优惠已扣除）。
func GetRefundQuote(userId int, topUpId int) (*RefundQuote, error) {
	ctx, err := loadRefundableContext(DB, userId, topUpId)
	if err != nil {
		return nil, err
	}
	return &RefundQuote{
		PaidMoney:       ctx.paid,
		DiscountMoney:   topUpDiscountMoney(&ctx.topUp),
		RefundableMoney: ctx.refundable,
		Currency:        ctx.topUp.Currency,
	}, nil
}

// CreateRefundRequest 校验并创建退款申请；同一订单仅允许一条待处理申请。
// requestMoney 必须为正数（最多两位小数）且不超过当前可退上限。
func CreateRefundRequest(userId int, topUpId int, reason string, requestMoney decimal.Decimal) (*RefundRequest, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" || utf8.RuneCountInString(reason) > refundReasonMaxRunes {
		return nil, ErrRefundReasonRequired
	}
	ctx, err := loadRefundableContext(DB, userId, topUpId)
	if err != nil {
		return nil, err
	}
	if !ctx.refundable.IsPositive() {
		return nil, ErrRefundNoBalance
	}
	if !requestMoney.IsPositive() || !requestMoney.Equal(requestMoney.Round(2)) {
		return nil, ErrRefundAmountInvalid
	}
	if requestMoney.GreaterThan(ctx.refundable) {
		return nil, fmt.Errorf("%w (max %s)", ErrRefundExceedsBalance, ctx.refundable.StringFixed(2))
	}
	creditedQuota, _ := topUpCreditedQuota(&ctx.topUp)
	request := &RefundRequest{
		UserId:          userId,
		TopUpId:         ctx.topUp.Id,
		TradeNo:         ctx.topUp.TradeNo,
		Reason:          reason,
		Status:          RefundStatusPending,
		Amount:          ctx.topUp.Amount,
		Money:           decimal.NewFromFloat(ctx.topUp.Money),
		FeeMoney:        ctx.topUp.FeeMoney,
		PaidMoney:       ctx.paid,
		DiscountMoney:   topUpDiscountMoney(&ctx.topUp),
		RequestMoney:    requestMoney,
		RefundableMoney: ctx.refundable,
		CreditedQuota:   creditedQuota,
		Currency:        ctx.topUp.Currency,
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		var existing int64
		// pending 或已 approved 的申请都阻止再次申请；仅被驳回可重试
		if err := tx.Model(&RefundRequest{}).
			Where("top_up_id = ? AND status IN ?", ctx.topUp.Id, []string{RefundStatusPending, RefundStatusApproved}).
			Count(&existing).Error; err != nil {
			return err
		}
		if existing > 0 {
			return ErrRefundDuplicate
		}
		return tx.Create(request).Error
	})
	if err != nil {
		return nil, err
	}
	return request, nil
}

func GetUserRefundRequests(userId int) ([]RefundRequest, error) {
	var rows []RefundRequest
	err := DB.Where("user_id = ?", userId).Order("created_at DESC, id DESC").Find(&rows).Error
	return rows, err
}

// AdminListRefundRequests 管理员分页列表，可按状态过滤。
func AdminListRefundRequests(status string, start int, size int) ([]RefundRequest, int64, error) {
	var total int64
	q := DB.Model(&RefundRequest{})
	if status != "" {
		q = q.Where("status = ?", status)
	}
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []RefundRequest
	err := q.Order("created_at DESC, id DESC").Offset(start).Limit(size).Find(&rows).Error
	return rows, total, err
}

// ReviewRefundRequest 管理员审批：action=approve|reject，驳回必须填写备注。
// 乐观锁同 ReviewInvoiceRequest：version 不匹配或状态非 pending 分别报错。
func ReviewRefundRequest(id int, reviewerId int, action string, note string, expectedVersion int) (*RefundRequest, error) {
	note = strings.TrimSpace(note)
	// 输入是动作动词，落库是状态：approve→approved, reject→rejected
	switch action {
	case "approve":
		action = RefundStatusApproved
	case "reject":
		action = RefundStatusRejected
	}
	approved := action == RefundStatusApproved
	if (!approved && action != RefundStatusRejected) || (!approved && note == "") || len([]rune(note)) > 500 {
		return nil, ErrRefundReviewInput
	}
	var request RefundRequest
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Where("id = ?", id).Take(&request).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrRefundNotFound
			}
			return err
		}
		if request.Version != expectedVersion {
			return ErrRefundVersion
		}
		if request.Status != RefundStatusPending {
			return ErrRefundStatus
		}
		now := common.GetTimestamp()
		return tx.Model(&request).Updates(map[string]any{
			"status":      action,
			"review_note": note,
			"reviewer_id": reviewerId,
			"reviewed_at": now,
			"updated_at":  now,
			"version":     gorm.Expr("version + 1"),
		}).Error
	})
	if err != nil {
		return nil, err
	}
	return &request, nil
}
