import React, { useState, useEffect } from "react";
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  KeyRound,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import {
  loginUser,
  resendMfaLogin,
  requestPasswordReset,
  confirmPasswordReset,
  verifyMfaLogin,
} from "../services/authApi";
import type { AdminUser } from "../types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

interface LoginProps {
  onLoginSuccess?: (user: AdminUser) => void;
  onNavigateHome?: () => void;
}

export default function Login({ onLoginSuccess }: LoginProps) {
  const [viewMode, setViewMode] = useState<"login" | "mfa" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(true);
  const [twoFactorError, setTwoFactorError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // MFA Challenge State
  const [mfaCode, setMfaCode] = useState("");
  const [challengeId, setChallengeId] = useState<string | undefined>(undefined);
  const [emailMasked, setEmailMasked] = useState<string | undefined>(undefined);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  // Forgot Password State
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotSubmitted, setForgotSubmitted] = useState(false);
  const [forgotMessage, setForgotMessage] = useState("");
  const [resetChallengeId, setResetChallengeId] = useState<string | null>(null);
  const [resetCode, setResetCode] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetCompleted, setResetCompleted] = useState(false);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Enforce mandatory Two-Step Verification
    if (!twoFactorEnabled) {
      setTwoFactorError(
        "Two-step verification is required for Admin Portal access. Please enable it to continue.",
      );
      return;
    }

    const trimmedInput = email.trim();
    if (!trimmedInput) {
      setError("Please enter your admin username or email address.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setLoading(true);
    try {
      const response = await loginUser({
        email: trimmedInput,
        password,
      });

      if (response.success && response.user) {
        setChallengeId(response.challengeId);
        setEmailMasked(response.emailMasked);
        setResendCooldown(response.resendCooldownSeconds ?? 30);
        setResendNotice(null);
        // Credentials valid. Enforce mandatory Step 2: enter verification code
        setViewMode("mfa");
        setError(null);
      }
    } catch (err: any) {
      setError((err as any)?.message || "Incorrect email or password");
    } finally {
      setLoading(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const codeToVerify = useRecoveryCode ? recoveryCode.trim() : mfaCode.trim();
    if (!codeToVerify) {
      setError("Please enter the verification code.");
      return;
    }

    setLoading(true);
    try {
      const res = await verifyMfaLogin({ code: mfaCode, challengeId, recoveryCode });
      if (res.success && res.user) {
        onLoginSuccess?.(res.user);
      }
    } catch (err: any) {
      setError((err as any)?.message || "Failed to verify 2FA code.");
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!forgotEmail.trim()) {
      setError("Please provide an email address.");
      return;
    }
    setLoading(true);
    try {
      const res = await requestPasswordReset({ email: forgotEmail });
      setForgotMessage(res.message);
      if (res.challengeId) {
        setResetChallengeId(res.challengeId);
        setForgotSubmitted(false);
      } else {
        setResetChallengeId(null);
        setForgotSubmitted(true);
      }
    } catch (err: any) {
      setError((err as any)?.message || "Password reset request failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleResetConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!resetChallengeId) {
      setError("Missing password reset challenge. Please request a new code.");
      return;
    }
    if (!resetCode.trim()) {
      setError("Please enter the 6-digit verification code.");
      return;
    }
    if (resetNewPassword.trim().length < 6) {
      setError("New password must be at least 6 characters long.");
      return;
    }
    setLoading(true);
    try {
      const res = await confirmPasswordReset({
        challengeId: resetChallengeId,
        code: resetCode,
        newPassword: resetNewPassword,
      });
      setForgotMessage(res.message);
      setResetCompleted(true);
      setForgotSubmitted(true);
      setResetChallengeId(null);
      setResetCode("");
      setResetNewPassword("");
    } catch (err: any) {
      setError((err as any)?.message || "Failed to reset password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-muted/30 text-foreground">
      {/* Top Bar */}
      <header className="border-b border-border bg-card px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <Logo size="sm" />
          <Badge variant="outline" className="gap-1.5 px-2.5 py-1 text-xs font-medium">
            <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            Store Management Console
          </Badge>
        </div>
      </header>

      {/* Main Single-Card Auth Area */}
      <main className="flex flex-1 items-center justify-center px-4 py-8 sm:py-12">
        <Card className="w-full max-w-md shadow-sm">
          <CardHeader className="space-y-3 border-b border-border pb-5 text-center">
            <div className="flex flex-col items-center gap-2">
              <Logo size="md" />
              <Badge variant="secondary" className="text-[11px] font-semibold tracking-wider">
                ADMIN CONSOLE
              </Badge>
            </div>

            {viewMode === "login" && (
              <div className="space-y-1">
                <CardTitle className="text-xl font-bold">Admin Sign In</CardTitle>
                <CardDescription>
                  Sign in to access the VERTEX administration portal.
                </CardDescription>
              </div>
            )}

            {viewMode === "mfa" && (
              <div className="space-y-1">
                <CardTitle className="text-xl font-bold">Two-Step Verification</CardTitle>
                <CardDescription>
                  Enter the verification code or emergency recovery key to access the Admin Portal.
                </CardDescription>
              </div>
            )}

            {viewMode === "forgot" && (
              <div className="space-y-1">
                <CardTitle className="text-xl font-bold">Reset Admin Password</CardTitle>
                <CardDescription>
                  Enter your email to request a password reset link.
                </CardDescription>
              </div>
            )}
          </CardHeader>

          <CardContent className="pt-6">
            {/* Step 1: Standard Login Form */}
            {viewMode === "login" && (
              <div role="region" aria-label="Sign In Form" className="space-y-4">
                {error && (
                  <div
                    role="alert"
                    aria-live="polite"
                    id="login-error-alert"
                    className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="login-email">Username or Email</Label>
                    <div className="relative">
                      <Mail
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        id="login-email"
                        data-testid="login-email-input"
                        type="text"
                        autoComplete="username"
                        placeholder="Enter username or email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (error) setError(null);
                        }}
                        disabled={loading}
                        className="pl-9"
                        aria-describedby={error ? "login-error-alert" : undefined}
                        required
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="login-password">Password</Label>
                      <button
                        type="button"
                        className="text-xs font-medium text-primary hover:underline"
                        onClick={() => {
                          setViewMode("forgot");
                          setError(null);
                        }}
                        tabIndex={0}
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        id="login-password"
                        data-testid="login-password-input"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder="••••••••••••"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (error) setError(null);
                        }}
                        disabled={loading}
                        className="pl-9 pr-10"
                        required
                      />
                      <button
                        type="button"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        tabIndex={-1}
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Two-Step Verification Checkbox & Inline Error */}
                  <div className="space-y-2 pt-1">
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                      <input
                        type="checkbox"
                        data-testid="admin-mfa-checkbox"
                        checked={twoFactorEnabled}
                        onChange={(e) => {
                          const val = e.target.checked;
                          setTwoFactorEnabled(val);
                          if (!val) {
                            setTwoFactorError(
                              "Two-step verification is required for Admin Portal access. Please enable it to continue.",
                            );
                          } else {
                            setTwoFactorError(null);
                          }
                        }}
                        className="h-4 w-4 rounded border-input accent-primary"
                      />
                      <span>Two-Step Verification</span>
                    </label>

                    {twoFactorError && (
                      <div
                        data-testid="admin-mfa-inline-error"
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                      >
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{twoFactorError}</span>
                      </div>
                    )}

                    <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="h-4 w-4 rounded border-input accent-primary"
                      />
                      <span>Remember this console session</span>
                    </label>
                  </div>

                  <Button
                    type="submit"
                    data-testid="login-submit-btn"
                    className="w-full"
                    disabled={loading}
                  >
                    {loading ? (
                      <span>Verifying Credentials...</span>
                    ) : (
                      <>
                        <span>Sign In to Admin Portal</span>
                        <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                      </>
                    )}
                  </Button>

                  {loading && (
                    <p role="status" className="text-center text-xs text-muted-foreground">
                      Sending verification code, this can take up to 30 seconds
                    </p>
                  )}
                </form>

                <div className="border-t border-border pt-4 text-center">
                  <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>HV VERTEX Store Management &bull; Admin Portal</span>
                  </p>
                </div>
              </div>
            )}

            {/* Step 2: Two-Step Verification View */}
            {viewMode === "mfa" && (
              <div role="region" aria-label="Two-Step Verification" className="space-y-4">
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                  {useRecoveryCode
                    ? "Enter your recovery key."
                    : emailMasked
                      ? `Enter the 6-digit verification code sent to ${emailMasked}.`
                      : "Enter the 6-digit verification code sent to your administrator email."}
                </div>

                {resendNotice && (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{resendNotice}</span>
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    aria-live="polite"
                    id="mfa-error-alert"
                    className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleMfaSubmit} noValidate className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="mfa-code-input">
                      {useRecoveryCode ? "Emergency Recovery Key" : "6-Digit Verification Code"}
                    </Label>
                    <div className="relative">
                      <KeyRound
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        id="mfa-code-input"
                        data-testid="mfa-code-input"
                        type="text"
                        autoComplete="one-time-code"
                        placeholder={useRecoveryCode ? "Enter recovery key" : "6-digit code"}
                        value={useRecoveryCode ? recoveryCode : mfaCode}
                        onChange={(e) => {
                          if (useRecoveryCode) {
                            setRecoveryCode(e.target.value);
                          } else {
                            setMfaCode(e.target.value);
                          }
                          if (error) setError(null);
                        }}
                        disabled={loading}
                        className="pl-9 font-mono tracking-wider"
                        required
                      />
                    </div>
                  </div>

                  <Button
                    type="submit"
                    data-testid="mfa-verify-btn"
                    className="w-full"
                    disabled={loading}
                  >
                    {loading ? (
                      <span>Validating Code...</span>
                    ) : (
                      <>
                        <span>Verify &amp; Continue</span>
                        <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                      </>
                    )}
                  </Button>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  {challengeId && (
                    <button
                      type="button"
                      data-testid="mfa-resend-btn"
                      className="font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={resendCooldown > 0 || resending || loading}
                      onClick={async () => {
                        if (!challengeId || resendCooldown > 0 || resending) return;
                        setResending(true);
                        setError(null);
                        setResendNotice(null);
                        try {
                          const res = await resendMfaLogin(challengeId);
                          setResendNotice(res.message || "A new verification code has been sent.");
                          setResendCooldown(res.retryAfterSeconds ?? 60);
                        } catch (resendErr: any) {
                          setError(resendErr?.message || "Failed to resend verification code.");
                          if (typeof resendErr?.retryAfterSeconds === "number") {
                            setResendCooldown(resendErr.retryAfterSeconds);
                          }
                        } finally {
                          setResending(false);
                        }
                      }}
                    >
                      {resendCooldown > 0
                        ? `Resend code in ${resendCooldown}s`
                        : resending
                          ? "Sending new code..."
                          : "Didn't receive code? Resend OTP"}
                    </button>
                  )}

                  <button
                    type="button"
                    className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setViewMode("login");
                      setChallengeId(undefined);
                      setEmailMasked(undefined);
                      setResendCooldown(0);
                      setResendNotice(null);
                      setMfaCode("");
                      setError(null);
                    }}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Back to Sign In</span>
                  </button>
                </div>

                <div className="border-t border-border pt-4 text-center">
                  <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Two-Step Verification is required for Admin Portal access.</span>
                  </p>
                </div>
              </div>
            )}

            {/* Step 3: Forgot Password View */}
            {viewMode === "forgot" && (
              <div role="region" aria-label="Password Reset Request" className="space-y-4">
                {forgotSubmitted ? (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-800 dark:text-emerald-300"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div>
                      <strong>{resetCompleted ? "Password Updated" : "Reset Request Sent"}</strong>
                      <p className="mt-1 text-xs">{forgotMessage}</p>
                    </div>
                  </div>
                ) : resetChallengeId ? (
                  <form onSubmit={handleResetConfirmSubmit} noValidate className="space-y-4">
                    {error && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                      </div>
                    )}

                    <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                      {forgotMessage}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="reset-otp-code">6-Digit Reset Code</Label>
                      <Input
                        id="reset-otp-code"
                        data-testid="reset-otp-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="000000"
                        value={resetCode}
                        onChange={(e) =>
                          setResetCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                        }
                        required
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="reset-new-password">New Password</Label>
                      <Input
                        id="reset-new-password"
                        data-testid="reset-password-input"
                        type="password"
                        placeholder="Minimum 6 characters"
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        required
                      />
                    </div>

                    <Button type="submit" className="w-full" disabled={loading}>
                      {loading ? "Resetting Password..." : "Verify Code & Reset Password"}
                    </Button>
                  </form>
                ) : (
                  <form onSubmit={handleForgotSubmit} noValidate className="space-y-4">
                    {error && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <Label htmlFor="forgot-email">Email Address</Label>
                      <div className="relative">
                        <Mail
                          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <Input
                          id="forgot-email"
                          type="email"
                          placeholder="admin@yourdomain.com"
                          value={forgotEmail}
                          onChange={(e) => setForgotEmail(e.target.value)}
                          className="pl-9"
                          required
                        />
                      </div>
                    </div>

                    <Button type="submit" className="w-full" disabled={loading}>
                      {loading ? "Sending Request..." : "Send Reset Code"}
                    </Button>
                  </form>
                )}

                <div className="text-center">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setViewMode("login");
                      setError(null);
                      setForgotSubmitted(false);
                      setResetChallengeId(null);
                      setResetCode("");
                      setResetNewPassword("");
                      setResetCompleted(false);
                    }}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Back to Admin Sign In</span>
                  </button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
