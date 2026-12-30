package controller

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

// GetRefundQuote 申请页预览：返回该单按当前余额折算的可退金额（优惠已扣除）。
func GetRefundQuote(c *gin.Context) {
	topUpId, err := strconv.Atoi(c.Query("top_up_id"))
	if err != nil || topUpId <= 0 {
		common.ApiErrorMsg(c, "Invalid top up id")
		return
	}
	quote, err := model.GetRefundQuote(c.GetInt("id"), topUpId)
	if err != nil {
		if errors.Is(err, model.ErrRefundNotRefundable) {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "This order is not refundable"})
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, quote)
}

// UploadRefundQr 上传退款收款码图片（multipart 'file'，≤5MB，PNG/JPEG/WebP/GIF
// 魔数校验），返回供申请单引用的随机文件名——文件名前缀绑定上传者。
func UploadRefundQr(c *gin.Context) {
	header, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "An image file is required"})
		return
	}
	file, err := header.Open()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, 6<<20))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	name, err := service.SaveRefundQrFile(c.GetInt("id"), content)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrRefundQrTooLarge):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Image must be under 5 MB"})
		case errors.Is(err, service.ErrRefundQrNotImage):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "File must be a PNG, JPEG, WebP or GIF image"})
		default:
			common.ApiError(c, err)
		}
		return
	}
	common.ApiSuccess(c, gin.H{"file": name})
}

// serveRefundQr 读取申请单的收款码并直接输出图片（审核界面内联显示）。
func serveRefundQr(c *gin.Context, request *model.RefundRequest) {
	content, mime, err := service.ReadRefundQrFile(request.QrImage)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrRefundQrMissing):
			c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "QR image not found"})
		case errors.Is(err, service.ErrRefundQrNameInvalid):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid QR image"})
		default:
			common.ApiError(c, err)
		}
		return
	}
	c.Data(http.StatusOK, mime, content)
}

// GetRefundQrImage 属主查看自己申请单上的收款码。
func GetRefundQrImage(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "Invalid refund request id")
		return
	}
	var request model.RefundRequest
	if err := model.DB.Where("id = ? AND user_id = ?", id, c.GetInt("id")).Take(&request).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "Refund request not found"})
		return
	}
	if request.QrImage == "" {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "No QR image on this request"})
		return
	}
	serveRefundQr(c, &request)
}

// AdminGetRefundQrImage 管理员审核时直接查看用户上传的收款码。
func AdminGetRefundQrImage(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "Invalid refund request id")
		return
	}
	var request model.RefundRequest
	if err := model.DB.Take(&request, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "Refund request not found"})
		return
	}
	if request.QrImage == "" {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "No QR image on this request"})
		return
	}
	serveRefundQr(c, &request)
}

// CreateRefundRequest 用户对已成功充值单发起退款申请：理由必填，金额必须为
// 正数（两位小数）且不超过按当前余额折算的可退上限（优惠部分不可退）。
// payout_info/qr_file 为可选的线下退款账户信息与收款码文件名。
func CreateRefundRequest(c *gin.Context) {
	var input struct {
		TopUpId    int    `json:"top_up_id"`
		Reason     string `json:"reason"`
		Amount     string `json:"amount"`
		PayoutInfo string `json:"payout_info"`
		QrFile     string `json:"qr_file"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil || input.TopUpId <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid refund request"})
		return
	}
	amount, err := decimal.NewFromString(strings.TrimSpace(input.Amount))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "A valid refund amount is required"})
		return
	}
	// 收款码文件名必须是本用户上传产物（前缀绑定 + 盘符存在性）
	userId := c.GetInt("id")
	qrFile := strings.TrimSpace(input.QrFile)
	if qrFile != "" {
		if !service.ValidateRefundQrName(qrFile, userId) {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid QR file reference"})
			return
		}
		if _, _, err := service.ReadRefundQrFile(qrFile); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "QR file not found, please upload again"})
			return
		}
	}
	request, err := model.CreateRefundRequest(userId, input.TopUpId, input.Reason, amount, input.PayoutInfo, qrFile)
	if err != nil {
		switch {
		case errors.Is(err, model.ErrRefundReasonRequired):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "A refund reason is required (max 500 characters)"})
		case errors.Is(err, model.ErrRefundDuplicate):
			c.JSON(http.StatusConflict, gin.H{"success": false, "message": "A refund request for this order is already pending"})
		case errors.Is(err, model.ErrRefundNotRefundable):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "This order is not refundable"})
		case errors.Is(err, model.ErrRefundNoBalance):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "No refundable balance on this order"})
		case errors.Is(err, model.ErrRefundPayoutInvalid):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid refund account info (max 500 characters)"})
		case errors.Is(err, model.ErrRefundAmountInvalid):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "A valid refund amount is required"})
		case errors.Is(err, model.ErrRefundExceedsBalance):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
		default:
			common.ApiError(c, err)
		}
		return
	}
	subject := fmt.Sprintf("新的退款申请 #%d", request.Id)
	content := fmt.Sprintf(
		"用户 #%d 对充值单 %s 发起退款申请（申请 %s %s / 实付 %s %s，待审核）",
		request.UserId, request.TradeNo,
		request.RequestMoney.StringFixed(2), request.Currency,
		request.PaidMoney.StringFixed(2), request.Currency,
	)
	go service.NotifyPaymentReviewAdmins(subject, content)
	common.ApiSuccess(c, request)
}

// ListMyRefundRequests 返回当前用户的退款申请列表（含状态）。
func ListMyRefundRequests(c *gin.Context) {
	rows, err := model.GetUserRefundRequests(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, rows)
}

// AdminListRefundRequests 管理员分页列表，?status=pending|approved|rejected 可选。
func AdminListRefundRequests(c *gin.Context) {
	page := common.GetPageQuery(c)
	rows, total, err := model.AdminListRefundRequests(c.Query("status"), page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(rows)
	common.ApiSuccess(c, page)
}

// AdminReviewRefundRequest 审批退款申请：approve|reject。只标记状态，
// 实际退款由运营在支付渠道人工完成；驳回必须填写备注。
func AdminReviewRefundRequest(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "Invalid refund request id")
		return
	}
	var input struct {
		Action          string `json:"action"`
		Note            string `json:"note"`
		ExpectedVersion int    `json:"expected_version"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil || input.ExpectedVersion <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Action, note and current record version are required"})
		return
	}
	request, err := model.ReviewRefundRequest(id, c.GetInt("id"), input.Action, input.Note, input.ExpectedVersion)
	if err != nil {
		switch {
		case errors.Is(err, model.ErrRefundNotFound):
			c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "Refund request not found"})
		case errors.Is(err, model.ErrRefundVersion):
			c.JSON(http.StatusConflict, gin.H{"success": false, "code": "VERSION_CONFLICT", "message": "Refund request changed, refresh and retry"})
		case errors.Is(err, model.ErrRefundStatus):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Refund request is not in a reviewable status"})
		case errors.Is(err, model.ErrRefundInsufficientQuota):
			c.JSON(http.StatusConflict, gin.H{"success": false, "code": "INSUFFICIENT_BALANCE", "message": "User balance no longer covers the requested amount; review the account before approving"})
		case errors.Is(err, model.ErrRefundChannelRefunded):
			c.JSON(http.StatusConflict, gin.H{"success": false, "code": "CHANNEL_REFUNDED", "message": "A channel refund was already applied to this order; reconcile via financial review to avoid double deduction"})
		case errors.Is(err, model.ErrRefundReviewInput):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "A valid action is required; rejecting needs a note"})
		default:
			common.ApiError(c, err)
		}
		return
	}
	recordManageAudit(c, "payment.refund_review", map[string]any{"refund_request_id": id, "action": input.Action, "note": input.Note})
	var subject, content string
	if request.Status == model.RefundStatusApproved {
		subject = fmt.Sprintf("退款申请 #%d 已通过", request.Id)
		content = fmt.Sprintf(
			"您对充值单 %s 的退款申请已通过审核，财务将按申请金额 %s %s 人工退款（优惠部分不予退还）。",
			request.TradeNo, request.RequestMoney.StringFixed(2), request.Currency,
		)
	} else {
		subject = fmt.Sprintf("退款申请 #%d 被驳回", request.Id)
		content = fmt.Sprintf(
			"您对充值单 %s 的退款申请被驳回。原因：%s",
			request.TradeNo, request.ReviewNote,
		)
	}
	model.NotifyInSite(request.UserId, dto.NotifyTypeRefundResult, subject, content)
	common.ApiSuccess(c, request)
}
