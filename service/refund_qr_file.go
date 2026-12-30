package service

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// 退款收款码图片：用户在退款申请中上传的收款二维码，管理员审核时直接转账。
// 文件名绑定上传者（qr-{userId}-{随机}.{ext}），申请单只存文件名，
// 与发票文件同目录策略但独立 REFUND_FILE_DIR 便于单独持久化。
const refundQrMaxBytes = 5 << 20 // 5 MiB

var (
	ErrRefundQrTooLarge    = errors.New("refund QR image exceeds the 5 MiB limit")
	ErrRefundQrNotImage    = errors.New("refund QR file must be a PNG/JPEG/WebP/GIF image")
	ErrRefundQrMissing     = errors.New("refund QR image is not stored on this server")
	ErrRefundQrNameInvalid = errors.New("invalid refund QR file name")

	// RefundFileDir holds user-uploaded refund QR images. REFUND_FILE_DIR
	// overrides the default for container deployments with persistent volumes.
	RefundFileDir = common.GetEnvOrDefaultString("REFUND_FILE_DIR", "./data/refunds")
)

var refundQrNamePattern = regexp.MustCompile(`^qr-\d+-[0-9a-f]{32}\.(png|jpg|jpeg|webp|gif)$`)

var refundQrMimes = map[string]string{
	"png":  "image/png",
	"jpg":  "image/jpeg",
	"jpeg": "image/jpeg",
	"webp": "image/webp",
	"gif":  "image/gif",
}

// detectRefundQrImage 按魔数识别图片类型（不信任扩展名与 Content-Type）。
func detectRefundQrImage(b []byte) (ext string, ok bool) {
	switch {
	case len(b) >= 8 && string(b[:8]) == "\x89PNG\r\n\x1a\n":
		return "png", true
	case len(b) >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF:
		return "jpg", true
	case len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		return "webp", true
	case len(b) >= 6 && (string(b[:6]) == "GIF87a" || string(b[:6]) == "GIF89a"):
		return "gif", true
	}
	return "", false
}

// SaveRefundQrFile 校验大小与图片魔数后落盘，返回供申请单引用的文件名。
func SaveRefundQrFile(userId int, content []byte) (string, error) {
	if userId <= 0 {
		return "", ErrRefundQrNameInvalid
	}
	if len(content) == 0 || len(content) > refundQrMaxBytes {
		return "", ErrRefundQrTooLarge
	}
	ext, ok := detectRefundQrImage(content)
	if !ok {
		return "", ErrRefundQrNotImage
	}
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		return "", err
	}
	if err := os.MkdirAll(RefundFileDir, 0o755); err != nil {
		return "", err
	}
	name := fmt.Sprintf("qr-%d-%s.%s", userId, hex.EncodeToString(random[:]), ext)
	tmp := filepath.Join(RefundFileDir, name+".tmp")
	if err := os.WriteFile(tmp, content, 0o600); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, filepath.Join(RefundFileDir, name)); err != nil {
		return "", err
	}
	return name, nil
}

// ValidateRefundQrName 校验文件名形态并绑定上传者——防止引用他人文件。
func ValidateRefundQrName(name string, userId int) bool {
	return refundQrNamePattern.MatchString(name) &&
		strings.HasPrefix(name, fmt.Sprintf("qr-%d-", userId))
}

func refundQrMime(name string) string {
	return refundQrMimes[strings.TrimPrefix(filepath.Ext(name), ".")]
}

// ReadRefundQrFile 读取图片内容与 MIME；名字不合法或文件缺失返回对应错误。
func ReadRefundQrFile(name string) ([]byte, string, error) {
	if !refundQrNamePattern.MatchString(name) || filepath.Base(name) != name {
		return nil, "", ErrRefundQrNameInvalid
	}
	content, err := os.ReadFile(filepath.Join(RefundFileDir, name))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, "", ErrRefundQrMissing
		}
		return nil, "", err
	}
	return content, refundQrMime(name), nil
}
