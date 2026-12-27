package dto

type Notify struct {
	Type    string `json:"type"`
	Title   string `json:"title"`
	Content string `json:"content"`
	Values  []any  `json:"values"`
}

const ContentValueParam = "{{value}}"

const (
	NotifyTypeQuotaExceed                = "quota_exceed"
	NotifyTypeChannelUpdate              = "channel_update"
	NotifyTypeChannelTest                = "channel_test"
	NotifyTypeDistributorCommissionDue   = "distributor_commission_due"
	NotifyTypeDistributorWithdrawRequest = "distributor_withdraw_request"
	NotifyTypeDistributorLifecycle       = "distributor_lifecycle"
	NotifyTypeDistributorNewApplication  = "distributor_new_application"
	NotifyTypeRiskEscalation             = "risk_escalation"
	NotifyTypeInvoiceRequest             = "invoice_request"
	NotifyTypeInvoiceIssued              = "invoice_issued"
	NotifyTypePaymentRefund              = "payment_refund"
	NotifyTypeRefundRequest              = "refund_request"
	NotifyTypeRefundResult               = "refund_result"
)

func NewNotify(t string, title string, content string, values []any) Notify {
	return Notify{
		Type:    t,
		Title:   title,
		Content: content,
		Values:  values,
	}
}
