'use strict';

const crypto = require('crypto');
const PDFDocument = require('pdfkit');

function decodeLogoBuffer(logoUrl) {
  if (typeof logoUrl !== 'string' || !logoUrl.startsWith('data:image/')) return null;
  const commaIdx = logoUrl.indexOf(',');
  if (commaIdx === -1) return null;
  try {
    return Buffer.from(logoUrl.slice(commaIdx + 1), 'base64');
  } catch {
    return null;
  }
}

function maskPhone(phone) {
  if (!phone) return 'N/A';
  const s = String(phone).trim();
  if (s.length < 7) return '****';
  return `${s.slice(0, 3)}****${s.slice(-3)}`;
}

/**
 * Renders an official, tamper-verifiable PDF receipt buffer for verified (SUCCESSFUL or REFUNDED) transactions.
 */
function buildPaymentReceiptPdfBuffer(tx) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const doc = new PDFDocument({ margin: 48, size: 'A4' });

    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const orgName = tx.organization_name || 'GBS COMPANY OF MANAGEMENT SYSTEMS';
    const isRefund = tx.transaction_status === 'REFUNDED';
    const receiptNo = tx.receipt_number || `RCPT-${tx.payment_reference}`;
    const issuedAt = tx.confirmed_at ? new Date(tx.confirmed_at).toISOString() : new Date().toISOString();

    const canonicalFingerprint = JSON.stringify({
      receiptNo,
      paymentReference: tx.payment_reference,
      invoiceUid: tx.invoice_uid,
      amount: Number(tx.amount).toFixed(2),
      currency: tx.currency,
      status: tx.transaction_status,
      issuedAt
    });
    const verificationSha256 = crypto.createHash('sha256').update(canonicalFingerprint).digest('hex');

    const logoBuf = decodeLogoBuffer(tx.organization_logo_url);
    if (logoBuf) {
      try {
        doc.image(logoBuf, 48, 42, { fit: [42, 42] });
      } catch {}
    }

    const headerX = logoBuf ? 102 : 48;
    doc.fontSize(13).fillColor('#6B0D18').text(orgName.toUpperCase(), headerX, 46);
    doc.fontSize(8.5).fillColor('#92620A').text('POWERED BY GBS COMPANY OF MANAGEMENT SYSTEMS — OFFICIAL PAYMENT ENGINE', headerX, 64);

    doc.y = Math.max(doc.y, 94);
    doc
      .fontSize(17)
      .fillColor(isRefund ? '#991b1b' : '#0f172a')
      .text(isRefund ? 'OFFICIAL PAYMENT REFUND RECEIPT' : 'OFFICIAL PAYMENT RECEIPT', 48, doc.y);
    doc.moveDown(0.3);
    doc
      .fontSize(9.5)
      .fillColor('#475569')
      .text(`Receipt No: ${receiptNo}   |   Status: ${tx.transaction_status}   |   Issued: ${issuedAt}`);
    doc.moveTo(48, doc.y + 8).lineTo(547, doc.y + 8).stroke('#C5A059');
    doc.moveDown(1.2);

    doc.fontSize(11).fillColor('#0f172a').text('1. Transaction & Channel Summary');
    doc.moveDown(0.3);
    doc.fontSize(9.5).fillColor('#334155');
    doc.text(`Invoice Number: ${tx.invoice_uid || 'N/A'}`);
    doc.text(`Payment Reference: ${tx.payment_reference}`);
    doc.text(`Transaction UID: ${tx.transaction_uid}`);
    doc.text(`Payment Channel: ${tx.channel_type} (${tx.service_category || 'SERVICE'})`);
    doc.text(`Description: ${tx.invoice_description || 'GBS Service Settlement'}`);
    doc.text(`Provider / Method: ${tx.provider_code} / ${tx.payment_method}`);
    if (tx.customer_momo_number) {
      doc.text(`Payer MoMo Number (Masked): ${maskPhone(tx.customer_momo_number)}`);
    }
    doc.text(`Payer: ${tx.payer_name || 'Authorized Account'} (${tx.payer_email || 'N/A'})`);
    doc.text(`Verified Recipient: ${tx.destination_name || orgName} (${tx.destination_account || 'Official Account'})`);
    doc.moveDown(0.9);

    doc.fontSize(11).fillColor('#0f172a').text('2. Financial Accounting Breakdown');
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor('#0f172a');
    doc.text(`Amount Settled: ${tx.currency} ${Number(tx.amount).toFixed(2)}`);
    doc.fontSize(9.5).fillColor('#334155');
    doc.text(`Invoice Total: ${tx.currency} ${Number(tx.invoice_total || tx.amount).toFixed(2)}`);
    doc.text(`Cumulative Paid: ${tx.currency} ${Number(tx.invoice_paid || tx.amount).toFixed(2)}`);
    doc.text(`Remaining Balance: ${tx.currency} ${Number(tx.invoice_outstanding || 0).toFixed(2)}`);
    doc.text(`Invoice Status: ${tx.invoice_status || 'PAID'}`);
    if (isRefund && tx.refund_reason) {
      doc.moveDown(0.4);
      doc.fillColor('#991b1b').text(`Refund Reason: ${tx.refund_reason}`);
    }
    doc.moveDown(1.1);

    doc.moveTo(48, doc.y).lineTo(547, doc.y).stroke('#e2e8f0');
    doc.moveDown(0.6);
    doc.fontSize(8.5).fillColor('#475569');
    doc.text(`Cryptographic Receipt Verification SHA-256: ${verificationSha256}`);
    doc.text(
      'Security Notice: This receipt is issued exclusively after authoritative backend provider or finance verification. GBS never stores MoMo PINs, card PANs, CVVs, or banking OTPs.'
    );

    doc.end();
  });
}

module.exports = {
  buildPaymentReceiptPdfBuffer
};
