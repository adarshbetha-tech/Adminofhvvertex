import {
  sendOtpEmail,
  sendRegistrationOtpEmail,
  sendAdminAuthOtpEmail,
  sendPasswordResetEmail,
  sendOrderNotificationEmail,
  sendPaymentSuccessEmail,
  sendPaymentFailedEmail,
  verifySmtpConnection,
  type SendOtpEmailOptions,
  type EmailSendResult,
} from "./email/emailService";
import { maskEmail } from "./crypto";

export {
  sendOtpEmail,
  sendRegistrationOtpEmail,
  sendAdminAuthOtpEmail,
  sendPasswordResetEmail,
  sendOrderNotificationEmail,
  sendPaymentSuccessEmail,
  sendPaymentFailedEmail,
  verifySmtpConnection,
  type SendOtpEmailOptions,
  type EmailSendResult,
};

export interface OutboundEmailOptions {
  to: string;
  subject: string;
  text: string;
  html?: string;
  challengeId?: string;
  otp?: string;
  userName?: string;
}

export interface EmailDispatchResult {
  success: boolean;
  transport: "RESEND" | "SMTP" | "MOCK" | "DEV_LOGGER" | "SYSTEM_LOGGER";
  recipientMasked: string;
  messageId?: string | undefined;
  error?: string | undefined;
}

/**
 * Dispatches an outbound email using Nodemailer SMTP with safe fallback.
 */
export async function sendEmail(options: OutboundEmailOptions): Promise<EmailDispatchResult> {
  // Extract OTP from text or options if present
  let otp = options.otp;
  if (!otp && options.text) {
    const match = options.text.match(/(?:code is:?|OTP is:?)\s*([0-9]{6})/i);
    if (match) {
      otp = match[1];
    }
  }

  if (!otp) {
    return {
      success: false,
      transport: "SYSTEM_LOGGER",
      recipientMasked: options.to ? options.to.replace(/^(.).*(@.*)$/, "$1***$2") : "",
      error: "Missing OTP verification code.",
    };
  }

  const result = await sendOtpEmail({
    to: options.to,
    otp,
    userName: options.userName,
    challengeId: options.challengeId,
  });

  return {
    success: result.success,
    transport: result.transport === "DEV_LOGGER" ? "SYSTEM_LOGGER" : result.transport,
    recipientMasked: result.recipientMasked,
    messageId: result.messageId,
    error: result.error,
  };
}


