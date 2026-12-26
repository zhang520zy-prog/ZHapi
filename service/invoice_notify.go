package service

import (
	"fmt"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service/authz"
)

// NotifyInvoiceReviewAdmins 新开票申请通知所有有 invoice.review 权限的管理员
// （root 与获得基线/覆写授权的管理员），站内铃铛 + 按各自通知设置的外部通道，
// 照 NotifyDistributorReviewAdmins 的写法；失败只记日志。
func NotifyInvoiceReviewAdmins(subject string, content string) {
	var users []model.User
	if err := model.DB.
		Select("id", "email", "role", "status", "setting").
		Where("status = ? AND role >= ?", common.UserStatusEnabled, common.RoleAdminUser).
		Find(&users).Error; err != nil {
		common.SysLog(fmt.Sprintf("failed to query invoice review admins: %s", err.Error()))
		return
	}
	notification := dto.NewNotify(dto.NotifyTypeInvoiceRequest, subject, content, nil)
	for _, user := range users {
		if !authz.Can(user.Id, user.Role, authz.InvoiceReview) {
			continue
		}
		model.NotifyInSite(user.Id, dto.NotifyTypeInvoiceRequest, subject, content)
		if err := NotifyUser(user.Id, user.Email, user.GetSetting(), notification); err != nil {
			common.SysLog(fmt.Sprintf("failed to notify admin %d for new invoice request: %s", user.Id, err.Error()))
		}
	}
}
