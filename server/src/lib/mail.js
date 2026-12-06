import nodemailer from 'nodemailer';

let transporter = null;
if (process.env.SMTP_HOST) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

// Never throws: a failed e-mail must not break the request (the in-app notification still exists).
export async function sendMail(to, subject, text) {
  try {
    if (!transporter) {
      console.log(`\n[MAIL to ${to}] ${subject}\n${text}\n`); // dev mode: print instead of sending
      return;
    }
    await transporter.sendMail({ from: process.env.MAIL_FROM, to, subject, text });
  } catch (e) {
    console.error('Mail failed:', e.message);
  }
}
