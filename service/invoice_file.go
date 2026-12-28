package service

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/system_setting"
)

// Invoice PDF files are stored on local disk keyed by invoice id. The
// capability query parameter grants bearer-style read access to exactly one
// invoice file — the same model as task artifact content URLs.
const (
	InvoiceFileAccessQueryParameter = "access"
	invoiceFileAccessVersion        = "v1"
	invoiceFileAccessLength         = 43
	invoiceFileMaxBytes             = 10 << 20 // 10 MiB
)

var (
	ErrInvoiceFileAccessInvalid = errors.New("invoice file access is invalid")
	ErrInvoiceFileTooLarge      = errors.New("invoice file exceeds the 10 MiB limit")
	ErrInvoiceFileNotPDF        = errors.New("invoice file must be a PDF document")
	ErrInvoiceFileMissing       = errors.New("invoice file is not stored on this server")

	// InvoiceFileDir holds issued invoice PDFs. INVOICE_FILE_DIR overrides the
	// default for container deployments that mount a persistent volume.
	InvoiceFileDir = common.GetEnvOrDefaultString("INVOICE_FILE_DIR", "./data/invoices")
)

func invoiceFilePath(invoiceId int) string {
	return filepath.Join(InvoiceFileDir, fmt.Sprintf("invoice-%d.pdf", invoiceId))
}

// SaveInvoiceFile validates the PDF payload and persists it under the
// deterministic per-invoice path. Only the file name is stored in the DB —
// the path itself is derived, so re-uploading simply overwrites.
func SaveInvoiceFile(invoiceId int, name string, content []byte) error {
	if invoiceId <= 0 {
		return ErrInvoiceFileAccessInvalid
	}
	if len(content) == 0 || len(content) > invoiceFileMaxBytes {
		return ErrInvoiceFileTooLarge
	}
	// %PDF magic bytes — guards against mislabeled uploads.
	if len(content) < 5 || string(content[:4]) != "%PDF" {
		return ErrInvoiceFileNotPDF
	}
	if err := os.MkdirAll(InvoiceFileDir, 0o755); err != nil {
		return err
	}
	tmp := invoiceFilePath(invoiceId) + ".tmp"
	if err := os.WriteFile(tmp, content, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, invoiceFilePath(invoiceId))
}

func ReadInvoiceFile(invoiceId int) ([]byte, error) {
	if invoiceId <= 0 {
		return nil, ErrInvoiceFileAccessInvalid
	}
	content, err := os.ReadFile(invoiceFilePath(invoiceId))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, ErrInvoiceFileMissing
		}
		return nil, err
	}
	return content, nil
}

func invoiceFileAccessMessage(invoiceId, userId int) []byte {
	return []byte(invoiceFileAccessVersion + "\x00" + strconv.Itoa(invoiceId) + "\x00" + strconv.Itoa(userId))
}

// IssueInvoiceFileAccess creates a stable, long-lived capability bound to one
// invoice id and its owner, signed with CryptoSecret — mirrors the task
// artifact access token.
func IssueInvoiceFileAccess(invoiceId, userId int) (string, error) {
	if invoiceId <= 0 || userId <= 0 || common.CryptoSecret == "" {
		return "", ErrInvoiceFileAccessInvalid
	}
	mac := hmac.New(sha256.New, []byte(common.CryptoSecret))
	_, _ = mac.Write(invoiceFileAccessMessage(invoiceId, userId))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

// VerifyInvoiceFileAccess checks the signature in constant time.
func VerifyInvoiceFileAccess(access string, invoiceId, userId int) bool {
	if len(access) != invoiceFileAccessLength || invoiceId <= 0 || userId <= 0 ||
		common.CryptoSecret == "" {
		return false
	}
	actual, err := base64.RawURLEncoding.Strict().DecodeString(access)
	if err != nil || len(actual) != sha256.Size {
		return false
	}
	mac := hmac.New(sha256.New, []byte(common.CryptoSecret))
	_, _ = mac.Write(invoiceFileAccessMessage(invoiceId, userId))
	return hmac.Equal(actual, mac.Sum(nil))
}

// BuildInvoiceFileURL returns the absolute download URL carrying the signed
// capability. ServerAddress is the base; request Host headers are not trusted.
func BuildInvoiceFileURL(invoiceId, userId int) (string, error) {
	base := strings.TrimSpace(system_setting.ServerAddress)
	if base == "" {
		return "", errors.New("server address is not configured")
	}
	baseURL, err := url.Parse(base)
	if err != nil || baseURL.Host == "" {
		return "", errors.New("server address is invalid")
	}
	access, err := IssueInvoiceFileAccess(invoiceId, userId)
	if err != nil {
		return "", err
	}
	baseURL.Path = strings.TrimRight(baseURL.Path, "/") + fmt.Sprintf("/api/user/invoices/%d/file", invoiceId)
	query := baseURL.Query()
	query.Set(InvoiceFileAccessQueryParameter, access)
	baseURL.RawQuery = query.Encode()
	return baseURL.String(), nil
}
