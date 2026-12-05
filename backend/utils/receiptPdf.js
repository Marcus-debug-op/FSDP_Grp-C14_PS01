// Builds the PDF receipt for one successful payment (FSDP-109).
// Uses pdfkit's built-in Helvetica, so no font files are needed.
import PDFDocument from "pdfkit";

const ACCENT = "#a83f31"; // the site's red (--accent in frontend/src/css/index.css)
const MUTED = "#5b5650";  // the site's grey text (--muted)
const LINE = "#e2dfdb";   // the site's border colour (--line)

const money = (cents) => `S$${(cents / 100).toFixed(2)}`;

// "4 Dec 2026" from "2026-12-04".
function dateText(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-SG", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

const PURPOSE = {
  membership: "Membership fee",
  credit_topup: "Lesson credits",
  grading_fee: "Grading fee",
  other: "Payment",
};

// What the payment was for, in one line, e.g. "Annual Renewal membership, 1 Jan 2027 to 31 Dec 2027".
export function receiptItem(r) {
  if (r.purpose === "membership") {
    if (r.plan_name === "Registration (New Member)") return "Registration fee (new member)";
    if (r.plan_name && r.membership_start) {
      return `${r.plan_name} membership, ${dateText(r.membership_start)} to ${dateText(r.membership_end)}`;
    }
    return r.plan_name ? `${r.plan_name} membership` : PURPOSE.membership;
  }
  if (r.purpose === "credit_topup" && r.credits) {
    return `${r.credits} lesson credits (1 credit = 1 lesson)`;
  }
  if (r.purpose === "grading_fee" && r.grading_belt) {
    return `Grading fee for ${r.grading_belt}${r.grading_date ? `, grading on ${dateText(r.grading_date)}` : ""}`;
  }
  return PURPOSE[r.purpose] || PURPOSE.other;
}

// Writes the receipt into `stream` (an Express response) and ends it.
// receipt = the row from paymentModel.findReceipt, plus `number`.
export function writeReceiptPdf(receipt, stream) {
  const doc = new PDFDocument({
    size: "A4",
    margin: 56,
    info: { Title: `Receipt ${receipt.number}`, Author: "Aikido Shinju-Kai" },
  });
  doc.pipe(stream);

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  // Heading
  doc.font("Helvetica-Bold").fontSize(20).fillColor(ACCENT).text("Aikido Shinju-Kai", left, 56);
  doc.font("Helvetica").fontSize(11).fillColor(MUTED).text("Payment receipt");
  doc.moveTo(left, doc.y + 12).lineTo(left + width, doc.y + 12).lineWidth(2).strokeColor(ACCENT).stroke();

  // Receipt details
  let y = doc.y + 32;
  const row = (label, value) => {
    doc.font("Helvetica").fontSize(10).fillColor(MUTED).text(label.toUpperCase(), left, y, { width: 140, characterSpacing: 1 });
    doc.font("Helvetica").fontSize(11).fillColor("#000").text(value, left + 150, y, { width: width - 150 });
    y = doc.y + 10;
  };
  row("Receipt number", receipt.number);
  row("Date", dateText(receipt.paid_on));
  row("Billed to", `${receipt.full_name}\n${receipt.email}`);
  row("Paid by", "Card, online through Stripe");

  // Item and amount
  y += 18;
  doc.font("Helvetica-Bold").fontSize(10).fillColor(MUTED);
  doc.text("ITEM", left, y, { characterSpacing: 1 });
  doc.text("AMOUNT", left, y, { width, align: "right", characterSpacing: 1 });
  y = doc.y + 6;
  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(1).strokeColor(LINE).stroke();

  y += 10;
  const amountWidth = 110;
  doc.font("Helvetica").fontSize(11).fillColor("#000");
  doc.text(receiptItem(receipt), left, y, { width: width - amountWidth - 10 });
  const itemBottom = doc.y;
  doc.text(money(receipt.amount_cents), left + width - amountWidth, y, { width: amountWidth, align: "right" });
  y = Math.max(itemBottom, doc.y) + 10;
  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(1).strokeColor(LINE).stroke();

  y += 12;
  doc.font("Helvetica-Bold").fontSize(12).fillColor("#000");
  doc.text("Total paid", left, y);
  doc.text(money(receipt.amount_cents), left, y, { width, align: "right" });

  // Footer
  doc.font("Helvetica").fontSize(9).fillColor(MUTED);
  doc.text(
    "All purchases are final. Credits and memberships are non-refundable.\nKeep this receipt for your records.",
    left, doc.y + 40, { width }
  );

  doc.end();
}
