import nodemailer from "nodemailer";

export interface MailMessage {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

export interface MailTransport {
  verify(): Promise<void>;
  send(message: MailMessage): Promise<{ messageId: string }>;
}

export type MailTransportFactory = (credentials: { email: string; appPassword: string }) => MailTransport;

const gmailFactory: MailTransportFactory = ({ email, appPassword }) => {
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: email, pass: appPassword },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async verify() { await transporter.verify(); },
    async send(message) {
      const result = await transporter.sendMail(message);
      return { messageId: result.messageId };
    },
  };
};

let factory: MailTransportFactory = gmailFactory;

/** Tests replace the SMTP layer so no real mail is ever sent from CI. */
export function setMailTransportFactory(next: MailTransportFactory | null): void {
  factory = next ?? gmailFactory;
}

export function createMailTransport(credentials: { email: string; appPassword: string }): MailTransport {
  return factory(credentials);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Bodies are plain text; HTML is derived with escaping so stored content can never inject markup. */
export function renderHtml(text: string): string {
  return "<div style=\"font-family:Arial,sans-serif;font-size:14px;line-height:1.5\">" +
    escapeHtml(text).replace(/\r?\n/g, "<br>") + "</div>";
}
