import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';

const latin = fileURLToPath(new URL('../assets/fonts/Geist.ttf', import.meta.url));
const bengali = fileURLToPath(new URL('../assets/fonts/NotoSansBengali.ttf', import.meta.url));
type InvoiceOrder = {
  orderNumber: string;
  storeName: string;
  customerName: string;
  phone: string;
  address: string;
  createdAt: Date;
  totalAmount: number;
  paymentStatus: string;
  paymentMethod: string;
  status: string;
  items: {
    product: { name: string; price: number; discount: number };
    quantity: number;
    cents: number;
  }[];
};
const money = (amount: number) => `BDT ${amount.toFixed(2)}`;
const label = (value: string) => value.replaceAll('_', ' ');

export async function renderInvoice(order: InvoiceOrder): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    info: { Title: `nitya invoice ${order.orderNumber}` },
  });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.registerFont('latin', latin).registerFont('bengali', bengali);
  const left = 48;
  const right = doc.page.width - 48;
  let y = 48;
  function header() {
    doc.save();
    doc.translate(left, y);
    doc.scale(46 / 44);
    doc.roundedRect(0, 0, 44, 44, 12).fill('#C5F36B');
    doc.path('M12 31 V21 A10 10 0 0 1 32 21 V31').lineWidth(6).lineCap('round').stroke('#080808');
    doc.restore();
    doc.font('latin').fillColor('#080808');
    doc.fontSize(26).text('nitya', left + 58, y + 1, { lineBreak: false });
    doc.fontSize(10).text('everyday needs, simplified.', left + 58, y + 32, { lineBreak: false });
    y += 68;
  }
  function space(height: number) {
    if (y + height <= doc.page.height - 48) return;
    doc.addPage();
    y = 48;
    header();
  }
  // Explicit word wrapping permits mixed Bengali and Latin text without clipping.
  function line(value: string, size = 11, color = '#080808') {
    const words = value.replace(/[\r\n\t]+/g, ' ').split(/ +/);
    let x = left;
    const height = size * 1.7;
    space(height);
    for (const word of words) {
      const font = /[\u0980-\u09ff]/u.test(word) ? 'bengali' : 'latin';
      doc.font(font).fontSize(size).fillColor(color);
      const parts =
        doc.widthOfString(word) > right - left
          ? Array.from(
              new Intl.Segmenter('bn', { granularity: 'grapheme' }).segment(word),
              (part) => part.segment,
            )
          : [word];
      for (const part of parts) {
        doc.font(font).fontSize(size).fillColor(color);
        const width = doc.widthOfString(part);
        if (x + width > right) {
          y += height;
          space(height);
          x = left;
        }
        doc.font(font).fontSize(size).fillColor(color).text(part, x, y, { lineBreak: false });
        x += width;
      }
      x += doc.widthOfString(' ');
    }
    y += height;
  }
  function rule() {
    space(16);
    doc
      .moveTo(left, y + 5)
      .lineTo(right, y + 5)
      .lineWidth(0.7)
      .stroke('#DDDDDD');
    y += 16;
  }
  header();
  line('Order invoice', 24);
  line(order.orderNumber, 13);
  line(
    new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Dhaka',
    }).format(order.createdAt) + ' (Bangladesh time)',
    10,
    '#555555',
  );
  rule();
  line(`Store: ${order.storeName}`);
  line(`Customer: ${order.customerName}`);
  line(`Phone: ${order.phone}`);
  line(`Delivery: ${order.address}`);
  rule();
  line('Purchased items', 16);
  for (const item of order.items) {
    space(60);
    line(item.product.name, 13);
    line(
      `${item.quantity} x ${money(item.cents / 100)} = ${money((item.cents * item.quantity) / 100)}`,
    );
    if (item.product.discount > 0)
      line(
        `Original unit price: ${money(item.product.price)} | Discount: ${item.product.discount}%`,
        10,
        '#555555',
      );
    rule();
  }
  space(120);
  line(`Order total: ${money(order.totalAmount)}`, 19);
  line(`Payment method: ${order.paymentMethod === 'cod' ? 'Cash on delivery' : 'Online'}`);
  line(`Payment status: ${label(order.paymentStatus)}`);
  line(`Order status: ${label(order.status)}`);
  line(
    'Order record only. Not a tax invoice or proof of payment unless marked paid.',
    10,
    '#555555',
  );
  doc.end();
  return result;
}
