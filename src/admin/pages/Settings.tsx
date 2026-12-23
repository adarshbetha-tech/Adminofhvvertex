import React, { useState, useEffect } from "react";
import {
  Settings,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Building2,
  User,
  Lock,
  Database,
  Plug,
  Package,
  Truck,
  Zap,
  Info,
  X,
  Bell,
  Eye,
  EyeOff,
  KeyRound,
} from "lucide-react";
import {
  getSystemHealth,
  getLowStockThreshold,
  updateLowStockThreshold,
  getConsignorSettings,
  updateConsignorSettings,
  getAdminStoreSettings,
  updateAdminSocialLinks,
} from "../services/adminApi";
import { changePassword } from "../services/authApi";
import { validateSocialUrl, type SocialLinks } from "@/lib/socialLinks";
import { useToast } from "../context/ToastContext";
import { PageHeader, StatusBadge } from "../components/ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

const DEFAULT_OPERATIONAL_SETTINGS = {
  lowStockThreshold: 50,
  ordersPageSize: 10,
  inventoryTableDensity: "standard",
  autoRefreshInterval: "disabled",
  auditLogPageSize: 20,
};

interface AdminSettingsProps {
  healthStatus?: any;
  currentAdminUser?: any;
}

export default function AdminSettings({ healthStatus, currentAdminUser }: AdminSettingsProps) {
  const toast = useToast();
  const [currentHealth] = useState<any>(healthStatus);
  const [testingHealth, setTestingHealth] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);

  // Client-Side Session Operational Preferences
  const [operationalSettings, setOperationalSettings] = useState<any>(DEFAULT_OPERATIONAL_SETTINGS);
  const [savedSettings, setSavedSettings] = useState<any>(DEFAULT_OPERATIONAL_SETTINGS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [feedbackNotice, setFeedbackNotice] = useState<{ type: string; text: string } | null>(null);

  // Consignor & Logistics Dispatch Details
  const [consignorForm, setConsignorForm] = useState<any>(() => getConsignorSettings());
  const [savedConsignor, setSavedConsignor] = useState<any>(() => getConsignorSettings());
  const [consignorNotice, setConsignorNotice] = useState<{ type: string; text: string } | null>(
    null,
  );
  const [savingConsignor, setSavingConsignor] = useState(false);

  // Storefront Social Media Links
  const [socialLinks, setSocialLinks] = useState<SocialLinks>({
    linkedinUrl: "",
    instagramUrl: "",
  });
  const [savedSocialLinks, setSavedSocialLinks] = useState<SocialLinks>({
    linkedinUrl: "",
    instagramUrl: "",
  });
  const [socialErrors, setSocialErrors] = useState<Record<string, string>>({});
  const [savingSocial, setSavingSocial] = useState(false);

  // Account Password Change
  const [currentPasswordInput, setCurrentPasswordInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [confirmPasswordInput, setConfirmPasswordInput] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    const activeThreshold = getLowStockThreshold();
    setOperationalSettings((prev: any) => ({
      ...prev,
      lowStockThreshold: activeThreshold,
    }));
    setSavedSettings((prev: any) => ({
      ...prev,
      lowStockThreshold: activeThreshold,
    }));

    getAdminStoreSettings()
      .then((res) => {
        if (res && res.success && res.settings?.consignor_settings) {
          setConsignorForm(res.settings.consignor_settings);
          setSavedConsignor(res.settings.consignor_settings);
        }
        if (
          res &&
          res.success &&
          res.settings?.inventory_settings?.lowStockThreshold !== undefined
        ) {
          const dbThreshold = Number(res.settings.inventory_settings.lowStockThreshold);
          if (Number.isFinite(dbThreshold) && dbThreshold >= 0) {
            setOperationalSettings((prev: any) => ({ ...prev, lowStockThreshold: dbThreshold }));
            setSavedSettings((prev: any) => ({ ...prev, lowStockThreshold: dbThreshold }));
          }
        }
        if (res && res.success && res.settings?.store_info) {
          const loadedSocial: SocialLinks = {
            linkedinUrl:
              typeof res.settings.store_info.linkedinUrl === "string"
                ? res.settings.store_info.linkedinUrl
                : "",
            instagramUrl:
              typeof res.settings.store_info.instagramUrl === "string"
                ? res.settings.store_info.instagramUrl
                : "",
          };
          setSocialLinks(loadedSocial);
          setSavedSocialLinks(loadedSocial);
        }
      })
      .catch((err: any) => {
        const msg = err?.message || "Failed to load saved store settings from database.";
        setFeedbackNotice({ type: "error", text: msg });
      });
  }, []);

  const hasUnsavedChanges = JSON.stringify(operationalSettings) !== JSON.stringify(savedSettings);
  const hasSocialUnsavedChanges =
    socialLinks.linkedinUrl !== savedSocialLinks.linkedinUrl ||
    socialLinks.instagramUrl !== savedSocialLinks.instagramUrl;

  // Safe operator identity fallback
  const operator = currentAdminUser || {
    name: "Chief Administrator",
    email: "admin@vertex.local",
    role: "ADMIN",
    status: "ACTIVE",
  };

  const handleTestHealth = async () => {
    try {
      setTestingHealth(true);
      setTestResult(null);
      const startTime = performance.now();
      const res = await getSystemHealth();
      const latencyMs = Math.round(performance.now() - startTime);
      const dbStatusText = res.database?.connected
        ? `${res.database.type || "PostgreSQL"} database connected`
        : "Database status verified";
      setTestResult({
        type: "success",
        text: `Live Health Check Succeeded: Service is ${res.status} (${dbStatusText}).`,
        latencyMs,
        timestamp: res.timestamp || new Date().toISOString(),
        service: res.service || "vertex-admin-portal",
      });
      toast.success(`Live Health Check Succeeded (${latencyMs}ms): Service is ${res.status}`);
    } catch (err: any) {
      const errText = `Live Health Check Failed: ${(err as any)?.message}`;
      setTestResult({
        type: "error",
        text: errText,
        timestamp: new Date().toISOString(),
      });
      toast.error(errText);
    } finally {
      setTestingHealth(false);
    }
  };

  const handleFieldChange = (field: string, value: any) => {
    setOperationalSettings((prev: any) => ({
      ...prev,
      [field]: value,
    }));

    if (errors[field]) {
      setErrors((prev: any) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const validateSettings = () => {
    const errs: Record<string, string> = {};
    const thresholdNum = Number(operationalSettings.lowStockThreshold);
    if (isNaN(thresholdNum) || thresholdNum < 0 || !Number.isInteger(thresholdNum)) {
      errs["lowStockThreshold"] =
        "Low-stock alert threshold must be a non-negative whole number (0 or greater).";
    } else if (thresholdNum > 10000) {
      errs["lowStockThreshold"] = "Low-stock alert threshold cannot exceed 10,000 units.";
    }
    return errs;
  };

  const handleSavePreferences = async (e: any) => {
    e.preventDefault();
    const validationErrors = validateSettings();
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      setFeedbackNotice({
        type: "error",
        text: "Please resolve the validation errors before saving session preferences.",
      });
      toast.error("Please resolve the validation errors before saving session preferences.");
      return;
    }

    setErrors({});
    const newThreshold = Number(operationalSettings.lowStockThreshold);
    try {
      await updateLowStockThreshold(
        newThreshold,
        operator.fullName || operator.name || "Chief Administrator",
      );
      setSavedSettings({ ...operationalSettings, lowStockThreshold: newThreshold });
      setFeedbackNotice({
        type: "success",
        text: "Operational preferences updated successfully in PostgreSQL.",
      });
      toast.success("Operational preferences updated successfully.");
    } catch (err: any) {
      const msg = err?.message || "Failed to persist low-stock alert threshold in database.";
      setFeedbackNotice({
        type: "error",
        text: msg,
      });
      toast.error(msg);
    }
  };

  const handleResetPreferences = () => {
    setOperationalSettings({ ...savedSettings });
    setErrors({});
    setFeedbackNotice({
      type: "info",
      text: "Pending changes discarded. Reverted to previous session settings.",
    });
    toast.info("Pending changes discarded. Reverted to previous session settings.");
  };

  const handleRestoreDefaults = () => {
    setOperationalSettings({ ...DEFAULT_OPERATIONAL_SETTINGS, lowStockThreshold: 50 });
    setErrors({});
    setFeedbackNotice({
      type: "info",
      text: "Preferences reset to standard defaults. Click 'Save Session Preferences' to apply.",
    });
    toast.info("Preferences reset to standard defaults.");
  };

  const handleSocialFieldChange = (field: keyof SocialLinks, value: string) => {
    setSocialLinks((prev) => ({ ...prev, [field]: value }));
    if (socialErrors[field]) {
      setSocialErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleDiscardSocialLinks = () => {
    setSocialLinks({ ...savedSocialLinks });
    setSocialErrors({});
    setFeedbackNotice({
      type: "info",
      text: "Pending social media changes discarded.",
    });
    toast.info("Pending social media changes discarded.");
  };

  const handleSaveSocialLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    const linkedinCheck = validateSocialUrl(socialLinks.linkedinUrl, "linkedin");
    const instagramCheck = validateSocialUrl(socialLinks.instagramUrl, "instagram");

    const nextErrors: Record<string, string> = {};
    if (!linkedinCheck.valid) nextErrors["linkedinUrl"] = linkedinCheck.error;
    if (!instagramCheck.valid) nextErrors["instagramUrl"] = instagramCheck.error;

    if (Object.keys(nextErrors).length > 0) {
      setSocialErrors(nextErrors);
      setFeedbackNotice({
        type: "error",
        text: "Please fix the invalid social media URL before saving.",
      });
      toast.error("Please fix the invalid social media URL before saving.");
      return;
    }

    try {
      setSavingSocial(true);
      setSocialErrors({});
      const res = await updateAdminSocialLinks({
        linkedinUrl: linkedinCheck.valid ? linkedinCheck.value : "",
        instagramUrl: instagramCheck.valid ? instagramCheck.value : "",
      });
      const updated: SocialLinks = {
        linkedinUrl: res.linkedinUrl,
        instagramUrl: res.instagramUrl,
      };
      setSocialLinks(updated);
      setSavedSocialLinks(updated);
      setFeedbackNotice({
        type: "success",
        text: "Social media links saved successfully.",
      });
      toast.success("Social media links saved successfully.");
    } catch (err: any) {
      if (err?.fieldErrors) {
        setSocialErrors(err.fieldErrors);
      }
      const errMsg = err?.message || "Failed to save social media links.";
      setFeedbackNotice({
        type: "error",
        text: errMsg,
      });
      toast.error(errMsg);
    } finally {
      setSavingSocial(false);
    }
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordNotice(null);

    if (!currentPasswordInput || !newPasswordInput || !confirmPasswordInput) {
      const msg = "Current password, new password, and password confirmation are required.";
      setPasswordNotice({ type: "error", text: msg });
      toast.error(msg);
      return;
    }

    if (newPasswordInput.trim().length < 6) {
      const msg = "New password must be at least 6 characters long.";
      setPasswordNotice({ type: "error", text: msg });
      toast.error(msg);
      return;
    }

    if (newPasswordInput !== confirmPasswordInput) {
      const msg = "New password and confirmation password do not match.";
      setPasswordNotice({ type: "error", text: msg });
      toast.error(msg);
      return;
    }

    try {
      setChangingPassword(true);
      const res = await changePassword({
        currentPassword: currentPasswordInput,
        newPassword: newPasswordInput,
        confirmPassword: confirmPasswordInput,
      });
      const successMsg =
        res?.message ||
        "Password updated successfully. Other active sessions have been signed out.";
      setPasswordNotice({ type: "success", text: successMsg });
      setCurrentPasswordInput("");
      setNewPasswordInput("");
      setConfirmPasswordInput("");
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      toast.success(successMsg);
    } catch (err: any) {
      const errMsg = err?.message || "Failed to update password.";
      setPasswordNotice({ type: "error", text: errMsg });
      toast.error(errMsg);
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSaveConsignor = async (e: any) => {
    e.preventDefault();
    try {
      setSavingConsignor(true);
      setConsignorNotice(null);
      await updateConsignorSettings(
        consignorForm,
        operator.fullName || operator.name || "Chief Administrator",
      );
      setSavedConsignor({ ...consignorForm });
      setConsignorNotice({
        type: "success",
        text: "Logistics dispatch and consignor details saved successfully and will reflect on all courier manifests.",
      });
      toast.success("Logistics dispatch and consignor details saved successfully.");
    } catch (err: any) {
      const errMsg = `Failed to save consignor details: ${err.message || "Unknown error"}`;
      setConsignorNotice({
        type: "error",
        text: errMsg,
      });
      toast.error(errMsg);
    } finally {
      setSavingConsignor(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Settings"
        description="Store defaults, tax and shipping details, security policies, notification integrations, and session preferences."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleTestHealth}
            disabled={testingHealth}
            data-testid="run-health-diagnostic-btn"
            title="Ping backend health endpoint"
          >
            <Zap
              className={`mr-2 h-4 w-4 ${testingHealth ? "animate-pulse" : ""}`}
              aria-hidden="true"
            />
            {testingHealth ? "Pinging Health Endpoint..." : "Run Live Health Check"}
          </Button>
        }
      />

      {/* Quick Section Jump Links */}
      <nav aria-label="Settings sections" className="flex flex-wrap gap-2">
        <a
          href="#settings-store"
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <Building2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          Store
        </a>
        <a
          href="#settings-tax-shipping"
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <Truck className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          Tax &amp; Shipping
        </a>
        <a
          href="#settings-security"
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          Security
        </a>
        <a
          href="#settings-notifications"
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <Bell className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          Notifications
        </a>
      </nav>

      {/* Live Health Check Banner */}
      {testResult && (
        <div
          role="status"
          data-testid="health-diagnostic-banner"
          className={`flex items-start gap-3 rounded-lg border p-3.5 text-sm ${
            testResult.type === "success"
              ? "border-sky-500/30 bg-sky-500/10 text-foreground"
              : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
          }`}
        >
          {testResult.type === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <div className="flex-1">
            <strong className="font-semibold">{testResult.text}</strong>
            {testResult.latencyMs !== undefined && (
              <div className="mt-1 text-xs text-muted-foreground">
                Round-trip latency: <strong>{testResult.latencyMs} ms</strong> · Service:{" "}
                <code className="font-mono">{testResult.service}</code> · Verified at:{" "}
                {new Date(testResult.timestamp).toLocaleTimeString()}
              </div>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            onClick={() => setTestResult(null)}
            aria-label="Dismiss diagnostic notice"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {/* Feedback Banner */}
      {feedbackNotice && (
        <div
          role="status"
          data-testid="settings-feedback-banner"
          className={`flex items-center gap-3 rounded-lg border p-3.5 text-sm ${
            feedbackNotice.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : feedbackNotice.type === "error" || feedbackNotice.type === "warning"
                ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                : "border-sky-500/30 bg-sky-500/10 text-foreground"
          }`}
        >
          {feedbackNotice.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <div className="flex-1">{feedbackNotice.text}</div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            onClick={() => setFeedbackNotice(null)}
            aria-label="Dismiss notification"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {/* Configuration Scope Callout */}
      <div
        role="status"
        className="flex items-start gap-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3.5 text-sm text-foreground"
      >
        <ShieldCheck
          className="mt-0.5 h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400"
          aria-hidden="true"
        />
        <div className="leading-relaxed">
          <strong className="font-semibold">Configuration Scope:</strong> In this frontend
          environment, session preferences operate via browser storage alongside connected store
          settings endpoints.
        </div>
      </div>

      {/* SECTION GROUP 1: STORE */}
      <section id="settings-store" className="space-y-4">
        <div className="border-b border-border pb-2">
          <h2 className="text-lg font-semibold text-foreground">Store</h2>
          <p className="text-xs text-muted-foreground">
            Storefront identity, inventory alert thresholds, and administrator display preferences.
          </p>
        </div>

        {/* Store Identity & Commercial Defaults */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Building2 className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">Store Identity &amp; Pricing Defaults</CardTitle>
                <CardDescription>
                  Storefront brand details, currency configuration, and support contact
                </CardDescription>
              </div>
            </div>
            <Badge variant="secondary">Server Defaults (Read-Only)</Badge>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Store Brand Name</div>
              <div className="mt-1 font-semibold text-foreground">VERTEX</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Electronics, Microcontrollers &amp; Fasteners Store
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Commercial Currency</div>
              <div className="mt-1 font-semibold text-foreground">INR (₹) — Indian Rupee</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Decimal(10,2) precision (en-IN locale)
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Catalog Price Display Model</div>
              <div className="mt-1">
                <StatusBadge tone="info" label="Net Commercial Pricing" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Net catalog pricing displayed across storefront; zero tax additions at checkout.
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Billing &amp; Invoicing Model</div>
              <div className="mt-1">
                <StatusBadge tone="success" label="Commercial Invoicing" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Itemized invoices for institutional and individual purchasers
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">B2B Purchasing &amp; RFQs</div>
              <div className="mt-1">
                <StatusBadge tone="info" label="Corporate Procurement" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                RFQ quoting, wholesale order fulfillment, and institutional accounts
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Official Support Desk</div>
              <div className="mt-1">
                <code className="font-mono text-sm font-semibold text-foreground">
                  support@vertex.local
                </code>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Primary support and wholesale inquiries
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Social media */}
        <Card data-testid="settings-social-section">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Plug className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">Social media</CardTitle>
                <CardDescription>
                  Manage public LinkedIn and Instagram links shown in the storefront footer and
                  Contact page
                </CardDescription>
              </div>
            </div>
            {hasSocialUnsavedChanges && (
              <StatusBadge
                tone="warning"
                label="Unsaved Changes"
                testId="social-unsaved-changes-badge"
              />
            )}
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveSocialLinks} noValidate className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="social-linkedin-input">LinkedIn URL</Label>
                  <Input
                    id="social-linkedin-input"
                    type="url"
                    value={socialLinks.linkedinUrl}
                    onChange={(e) => handleSocialFieldChange("linkedinUrl", e.target.value)}
                    placeholder="https://www.linkedin.com/company/hv-vertex"
                    data-testid="social-linkedin-input"
                    aria-describedby="social-linkedin-hint social-linkedin-err"
                    className={socialErrors["linkedinUrl"] ? "border-destructive" : ""}
                  />
                  <p id="social-linkedin-hint" className="text-xs text-muted-foreground">
                    Example: https://www.linkedin.com/company/your-company (leave blank to hide)
                  </p>
                  {socialErrors["linkedinUrl"] && (
                    <p
                      id="social-linkedin-err"
                      role="alert"
                      className="text-xs font-semibold text-destructive"
                    >
                      {socialErrors["linkedinUrl"]}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="social-instagram-input">Instagram URL</Label>
                  <Input
                    id="social-instagram-input"
                    type="url"
                    value={socialLinks.instagramUrl}
                    onChange={(e) => handleSocialFieldChange("instagramUrl", e.target.value)}
                    placeholder="https://www.instagram.com/hvvertex"
                    data-testid="social-instagram-input"
                    aria-describedby="social-instagram-hint social-instagram-err"
                    className={socialErrors["instagramUrl"] ? "border-destructive" : ""}
                  />
                  <p id="social-instagram-hint" className="text-xs text-muted-foreground">
                    Example: https://www.instagram.com/yourhandle (leave blank to hide)
                  </p>
                  {socialErrors["instagramUrl"] && (
                    <p
                      id="social-instagram-err"
                      role="alert"
                      className="text-xs font-semibold text-destructive"
                    >
                      {socialErrors["instagramUrl"]}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <div>
                  {hasSocialUnsavedChanges ? (
                    <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>You have unsaved changes to your social media links.</span>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      Social media links are synchronized with the storefront.
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {hasSocialUnsavedChanges && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDiscardSocialLinks}
                      disabled={savingSocial}
                      data-testid="discard-social-links-btn"
                    >
                      Discard Changes
                    </Button>
                  )}
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!hasSocialUnsavedChanges || savingSocial}
                    data-testid="save-social-links-btn"
                  >
                    {savingSocial ? "Saving..." : "Save Social Links"}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Inventory Settings */}
        <Card data-testid="settings-inventory-section">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Package className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">Inventory Settings</CardTitle>
                <CardDescription>
                  Global stock thresholds, low-stock warnings, and inventory status rules
                </CardDescription>
              </div>
            </div>
            <StatusBadge
              tone="success"
              label={`Active Threshold: ${savedSettings.lowStockThreshold} Units`}
              testId="inventory-threshold-badge"
            />
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-muted/30 p-3.5">
                <div className="text-xs text-muted-foreground">Out of Stock Rule</div>
                <div className="mt-1 font-semibold text-destructive">Quantity &le; 0 Units</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Depleted or zero variant inventory
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/30 p-3.5">
                <div className="text-xs text-muted-foreground">In Stock Rule (Overlapping)</div>
                <div className="mt-1 font-semibold text-primary">Quantity &gt; 0 Units</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Any positive stock (including low stock items)
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/30 p-3.5">
                <div className="text-xs text-muted-foreground">Low Stock Warning Rule</div>
                <div className="mt-1 font-semibold text-amber-600 dark:text-amber-400">
                  1 &le; Qty &le; {operationalSettings.lowStockThreshold} Units
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Subset of In Stock at or below threshold
                </div>
              </div>
            </div>

            <div className="max-w-md space-y-1.5">
              <Label htmlFor="inv-low-stock-input">
                Global Low-Stock Alert Threshold (Units) *
              </Label>
              <div className="flex items-center gap-3">
                <Input
                  id="inv-low-stock-input"
                  type="number"
                  min="0"
                  max="10000"
                  step="1"
                  className={`w-40 ${errors["lowStockThreshold"] ? "border-destructive" : ""}`}
                  value={operationalSettings.lowStockThreshold}
                  onChange={(e) => handleFieldChange("lowStockThreshold", e.target.value)}
                  placeholder="50"
                />
                <span className="text-sm text-muted-foreground">
                  Default: <strong className="text-foreground">50 units</strong>
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Applied across Products catalog filters, Inventory management, and Dashboard
                metrics.
              </p>
              {errors["lowStockThreshold"] && (
                <p className="text-xs font-semibold text-destructive">
                  {errors["lowStockThreshold"]}
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Session Operational Preferences */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Settings className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">Session Operational Preferences</CardTitle>
                <CardDescription>
                  Customize thresholds and table display parameters for your active session
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {hasUnsavedChanges && (
                <StatusBadge
                  tone="warning"
                  label="Unsaved Changes"
                  testId="unsaved-changes-badge"
                />
              )}
              <Badge variant="secondary">Session Scope (Local)</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-foreground">
              <Info
                className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
                aria-hidden="true"
              />
              <div>
                <strong className="font-semibold">Session Scope Notice:</strong> These preferences
                adjust local thresholds and pagination sizing in your active browser session.
              </div>
            </div>

            <form onSubmit={handleSavePreferences} noValidate className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="pref-low-stock-threshold">
                    Low-Stock Alert Threshold (Units) *
                  </Label>
                  <Input
                    id="pref-low-stock-threshold"
                    type="number"
                    min="1"
                    max="1000"
                    step="1"
                    className={errors["lowStockThreshold"] ? "border-destructive" : ""}
                    value={operationalSettings.lowStockThreshold}
                    onChange={(e) => handleFieldChange("lowStockThreshold", e.target.value)}
                    aria-describedby="pref-low-stock-hint pref-low-stock-err"
                    required
                  />
                  <p id="pref-low-stock-hint" className="text-xs text-muted-foreground">
                    Products with stock at or below this quantity show a low-stock alert.
                  </p>
                  {errors["lowStockThreshold"] && (
                    <p id="pref-low-stock-err" className="text-xs font-semibold text-destructive">
                      {errors["lowStockThreshold"]}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pref-orders-page-size">Default Orders Page Size</Label>
                  <select
                    id="pref-orders-page-size"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                    value={operationalSettings.ordersPageSize}
                    onChange={(e) => handleFieldChange("ordersPageSize", Number(e.target.value))}
                  >
                    <option value={10}>10 Orders per page (Standard)</option>
                    <option value={20}>20 Orders per page</option>
                    <option value={50}>50 Orders per page (High Volume)</option>
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Pagination batch size when browsing orders.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pref-table-density">Table Display Density</Label>
                  <select
                    id="pref-table-density"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                    value={operationalSettings.inventoryTableDensity}
                    onChange={(e) => handleFieldChange("inventoryTableDensity", e.target.value)}
                  >
                    <option value="standard">Standard (Balanced Padding)</option>
                    <option value="compact">Compact (High Information Density)</option>
                    <option value="comfortable">Comfortable (Spacious Padding)</option>
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Adjusts row height and spacing across data tables.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pref-auto-refresh">Dashboard Auto-Refresh Cadence</Label>
                  <select
                    id="pref-auto-refresh"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                    value={operationalSettings.autoRefreshInterval}
                    onChange={(e) => handleFieldChange("autoRefreshInterval", e.target.value)}
                  >
                    <option value="disabled">Disabled (Manual Refresh Only)</option>
                    <option value="30s">Every 30 Seconds</option>
                    <option value="60s">Every 60 Seconds</option>
                    <option value="120s">Every 2 Minutes</option>
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Background refresh interval for live dashboard metrics.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pref-audit-page-size">Audit Trail Page Size</Label>
                  <select
                    id="pref-audit-page-size"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                    value={operationalSettings.auditLogPageSize}
                    onChange={(e) => handleFieldChange("auditLogPageSize", Number(e.target.value))}
                  >
                    <option value={10}>10 Log entries</option>
                    <option value={20}>20 Log entries (Default)</option>
                    <option value={50}>50 Log entries</option>
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Number of security audit log events requested per batch.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <div>
                  {hasUnsavedChanges ? (
                    <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>You have unsaved changes in your session preferences.</span>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      All session preferences are synchronized.
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRestoreDefaults}
                    title="Reset fields to system default values"
                  >
                    Reset to Defaults
                  </Button>

                  {hasUnsavedChanges && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleResetPreferences}
                      title="Discard current unsaved changes"
                    >
                      Discard Changes
                    </Button>
                  )}

                  <Button
                    type="submit"
                    size="sm"
                    disabled={!hasUnsavedChanges}
                    data-testid="save-preferences-btn"
                  >
                    Save Session Preferences
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      </section>

      {/* SECTION GROUP 2: TAX AND SHIPPING */}
      <section id="settings-tax-shipping" className="space-y-4">
        <div className="border-b border-border pb-2">
          <h2 className="text-lg font-semibold text-foreground">Tax and Shipping</h2>
          <p className="text-xs text-muted-foreground">
            Warehouse consignor registration, GST/business identifiers, and courier dispatch
            details.
          </p>
        </div>

        <Card data-testid="settings-consignor-section">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Truck className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">
                  Logistics Dispatch &amp; Consignor Settings
                </CardTitle>
                <CardDescription>
                  Verified warehouse dispatch information, legal business identity, and carrier
                  handover signatures
                </CardDescription>
              </div>
            </div>
            <StatusBadge tone="info" label="Carrier Handover Origin" />
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-foreground">
              <Info
                className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
                aria-hidden="true"
              />
              <div>
                <strong className="font-semibold">Authoritative Consignor Information:</strong>
                <div className="mt-1 text-muted-foreground">
                  These verified details are printed on Delhivery and Blue Dart courier handover
                  manifests. If unconfigured, clearly marked placeholders are displayed on manifest
                  prints.
                </div>
              </div>
            </div>

            {consignorNotice && (
              <div
                role="alert"
                className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
                  consignorNotice.type === "error"
                    ? "border-destructive/30 bg-destructive/10 text-destructive"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {consignorNotice.type === "error" ? (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{consignorNotice.text}</span>
              </div>
            )}

            <form onSubmit={handleSaveConsignor} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="consignor-company-input">Consignor Legal Entity Name *</Label>
                  <Input
                    id="consignor-company-input"
                    value={consignorForm.companyName}
                    onChange={(e) =>
                      setConsignorForm({ ...consignorForm, companyName: e.target.value })
                    }
                    placeholder="e.g. HV VERTEX INDUSTRIAL PRIVATE LIMITED"
                    data-testid="consignor-company-input"
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    Legal registered name for courier shipper records
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="consignor-gstin-input">
                    Consignor Business / Tax Identifier (Optional)
                  </Label>
                  <Input
                    id="consignor-gstin-input"
                    value={consignorForm.gstin}
                    onChange={(e) =>
                      setConsignorForm({ ...consignorForm, gstin: e.target.value.toUpperCase() })
                    }
                    placeholder="e.g. CORP-REG-001 / Business Reference"
                    data-testid="consignor-gstin-input"
                  />
                  <p className="text-xs text-muted-foreground">
                    Optional business registration or tax reference for dispatch documentation
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="consignor-phone-input">Warehouse Dispatch Contact Phone *</Label>
                  <Input
                    id="consignor-phone-input"
                    value={consignorForm.phone}
                    onChange={(e) => setConsignorForm({ ...consignorForm, phone: e.target.value })}
                    placeholder="e.g. +91 80 2839 0000"
                    data-testid="consignor-phone-input"
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    Direct phone line for carrier pickup coordination
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="consignor-email-input">Logistics Dispatch Email</Label>
                  <Input
                    id="consignor-email-input"
                    type="email"
                    value={consignorForm.contactEmail}
                    onChange={(e) =>
                      setConsignorForm({ ...consignorForm, contactEmail: e.target.value })
                    }
                    placeholder="e.g. logistics@vertex.local"
                    data-testid="consignor-email-input"
                  />
                  <p className="text-xs text-muted-foreground">
                    Contact for proof of delivery and handover queries
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="consignor-weight-input">Default Package Weight (KG)</Label>
                  <Input
                    id="consignor-weight-input"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="1000"
                    value={consignorForm.defaultPackageWeightKg ?? ""}
                    onChange={(e) => {
                      const val = e.target.value === "" ? null : parseFloat(e.target.value);
                      setConsignorForm({
                        ...consignorForm,
                        defaultPackageWeightKg: isNaN(val as number) ? null : val,
                      });
                    }}
                    placeholder="e.g. 0.50 (Optional fallback for Blue Dart)"
                    data-testid="consignor-weight-input"
                  />
                  <p className="text-xs text-muted-foreground">
                    Fallback package weight in KG for Blue Dart manifests when order items lack
                    weights.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="consignor-address-input">
                  Warehouse Dispatch Street Address &amp; Hub Location *
                </Label>
                <Textarea
                  id="consignor-address-input"
                  rows={2}
                  value={consignorForm.warehouseAddress}
                  onChange={(e) =>
                    setConsignorForm({ ...consignorForm, warehouseAddress: e.target.value })
                  }
                  placeholder="e.g. Plot 42, Industrial Area Phase 2, Bengaluru, Karnataka 560058"
                  data-testid="consignor-address-input"
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Physical warehouse pickup address supplied to courier pickup drivers
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button type="submit" disabled={savingConsignor} data-testid="save-consignor-btn">
                  {savingConsignor ? "Saving..." : "Save Consignor Dispatch Details"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConsignorForm({ ...savedConsignor })}
                  disabled={savingConsignor}
                >
                  Discard Changes
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </section>

      {/* SECTION GROUP 3: SECURITY */}
      <section id="settings-security" className="space-y-4">
        <div className="border-b border-border pb-2">
          <h2 className="text-lg font-semibold text-foreground">Security</h2>
          <p className="text-xs text-muted-foreground">
            Active operator identity, session policies, and client storage status.
          </p>
        </div>

        {/* Active Administrative Operator */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <User className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">Active Administrative Operator</CardTitle>
                <CardDescription>
                  Current authenticated identity and session credential verification
                </CardDescription>
              </div>
            </div>
            <StatusBadge tone="info" label="Active Session" />
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Operator Name</div>
              <div className="mt-1 font-semibold text-foreground">
                {operator.fullName || operator.name || "Chief Administrator"}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">Authenticated admin profile</div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Verified Email</div>
              <div className="mt-1">
                <code className="break-all font-mono text-xs font-semibold text-foreground">
                  {operator.email}
                </code>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">Administrator email</div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">System Role &amp; Scope</div>
              <div className="mt-1">
                <StatusBadge tone="danger" label="ADMIN (Full Access)" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">Administrative role</div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">CSRF Protection Boundary</div>
              <div className="mt-1">
                <Badge variant="secondary">Server Enforced</Badge>
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Request origin &amp; token boundary
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Change Administrator Password */}
        <Card data-testid="change-password-card">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <KeyRound className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">Change Password</CardTitle>
                <CardDescription>
                  Update your administrator password. Other active sessions will be signed out.
                </CardDescription>
              </div>
            </div>
            <Badge variant="secondary">PBKDF2-SHA512</Badge>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleChangePasswordSubmit} noValidate className="max-w-lg space-y-4">
              {passwordNotice && (
                <div
                  role={passwordNotice.type === "error" ? "alert" : "status"}
                  aria-live="polite"
                  data-testid={
                    passwordNotice.type === "error"
                      ? "change-password-error"
                      : "change-password-success"
                  }
                  className={`flex items-start gap-2.5 rounded-lg border p-3 text-sm ${
                    passwordNotice.type === "error"
                      ? "border-destructive/30 bg-destructive/10 text-destructive"
                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                  }`}
                >
                  {passwordNotice.type === "error" ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{passwordNotice.text}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="admin-current-password">Current Password</Label>
                <div className="relative">
                  <Input
                    id="admin-current-password"
                    data-testid="settings-current-password-input"
                    type={showCurrentPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Enter current password"
                    value={currentPasswordInput}
                    onChange={(e) => setCurrentPasswordInput(e.target.value)}
                    className="pr-10"
                    disabled={changingPassword}
                    required
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowCurrentPassword((prev) => !prev)}
                    aria-label={
                      showCurrentPassword ? "Hide current password" : "Show current password"
                    }
                    data-testid="toggle-current-password-visibility"
                  >
                    {showCurrentPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="admin-new-password">New Password</Label>
                <div className="relative">
                  <Input
                    id="admin-new-password"
                    data-testid="settings-new-password-input"
                    type={showNewPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Minimum 6 characters"
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                    className="pr-10"
                    disabled={changingPassword}
                    required
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                    data-testid="toggle-new-password-visibility"
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="admin-confirm-password">Confirm New Password</Label>
                <div className="relative">
                  <Input
                    id="admin-confirm-password"
                    data-testid="settings-confirm-password-input"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Re-enter new password"
                    value={confirmPasswordInput}
                    onChange={(e) => setConfirmPasswordInput(e.target.value)}
                    className="pr-10"
                    disabled={changingPassword}
                    required
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword
                        ? "Hide confirm new password"
                        : "Show confirm new password"
                    }
                    data-testid="toggle-confirm-password-visibility"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>

              <div className="pt-1">
                <Button
                  type="submit"
                  disabled={changingPassword}
                  data-testid="settings-change-password-submit"
                >
                  {changingPassword ? "Updating Password..." : "Change Password"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Security & Session Policies */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">Security &amp; Session Policies</CardTitle>
                <CardDescription>
                  Session protection, password hashing, and multi-factor authentication rules
                </CardDescription>
              </div>
            </div>
            <Badge variant="secondary">Security Policy</Badge>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Session Storage Medium</div>
              <div className="mt-1 text-sm font-medium text-foreground">
                HttpOnly Cookie / Browser Session
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Authenticated admin session isolation
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Session Lifetime</div>
              <div className="mt-1 text-sm font-medium text-foreground">7 Days</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Automatic expiry and rotation
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Password Cryptography</div>
              <div className="mt-1 text-sm font-medium text-foreground">bcrypt / PBKDF2</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Salted credential verification
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">MFA Specification</div>
              <div className="mt-1 text-sm font-medium text-foreground">
                Email OTP / TOTP Verification
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Two-step administrator sign-in
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Public Admin Registration</div>
              <div className="mt-1">
                <StatusBadge tone="danger" label="Strictly Blocked" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Provisioned administratively only
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Cookie SameSite Policy</div>
              <div className="mt-1 text-sm font-medium text-foreground">SameSite=Lax</div>
              <div className="mt-1 text-xs text-muted-foreground">Cross-site cookie protection</div>
            </div>
          </CardContent>
        </Card>

        {/* Database & Client Runtime Status */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Database className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">
                  PostgreSQL Database &amp; Runtime Status
                </CardTitle>
                <CardDescription>
                  Server database connectivity and UI preference configuration
                </CardDescription>
              </div>
            </div>
            <StatusBadge
              tone={currentHealth?.database?.connected ? "success" : "info"}
              label={
                currentHealth?.database?.connected ? "PostgreSQL Connected" : "Status Check Ready"
              }
            />
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Database Engine</div>
              <div className="mt-1 text-sm font-medium text-foreground">Supabase PostgreSQL</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Authoritative ledger for store &amp; admin data
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Client UI Storage</div>
              <div className="mt-1 text-sm font-medium text-foreground">
                Theme &amp; UI Preferences Only
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Zero business record fallback
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Live Engine Status</div>
              <div className="mt-1">
                <StatusBadge
                  tone="success"
                  label={currentHealth?.status ? currentHealth.status.toUpperCase() : "ONLINE"}
                />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">Client health status</div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Client System Time</div>
              <div className="mt-1 text-sm font-medium text-foreground">
                {currentHealth?.timestamp
                  ? new Date(currentHealth.timestamp).toLocaleString("en-IN")
                  : "Synchronized with Local Time"}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">ISO-8601 UTC clock</div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Service Runtime</div>
              <div className="mt-1">
                <code className="font-mono text-xs font-semibold text-foreground">
                  {currentHealth?.service || "vertex-admin-portal"}
                </code>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Vite + React Frontend Environment
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* SECTION GROUP 4: NOTIFICATIONS */}
      <section id="settings-notifications" className="space-y-4">
        <div className="border-b border-border pb-2">
          <h2 className="text-lg font-semibold text-foreground">Notifications</h2>
          <p className="text-xs text-muted-foreground">
            Payment gateway webhooks, courier status notifications, and email delivery settings.
          </p>
        </div>

        <Card data-testid="settings-integrations-section">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Plug className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-base">
                  E-Commerce Integrations &amp; Notifications
                </CardTitle>
                <CardDescription>
                  Status of payment gateways, courier logistics, and email notification channels
                </CardDescription>
              </div>
            </div>
            <Badge variant="secondary">Audit Verified</Badge>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Razorpay / UPI Payment Gateway</div>
              <div className="mt-1">
                <StatusBadge tone="warning" label="Sandbox / Webhook Boundary" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Orders start in PENDING status. Zero card/CVV storage.
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Cash on Delivery &amp; Bank Wire</div>
              <div className="mt-1">
                <StatusBadge tone="success" label="Configured & Active" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Supported payment method for B2B procurement and commercial accounts.
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">
                Courier Logistics (Delhivery / Blue Dart)
              </div>
              <div className="mt-1">
                <StatusBadge tone="info" label="Integration Staged" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Pan-India postal pincode checks with customer address ownership checks.
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">
                Email Notifications (SMTP Transport)
              </div>
              <div className="mt-1">
                <Badge variant="secondary">Unconfigured (Log Mode)</Badge>
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Transactional emails (confirmations, password resets) output to console logger.
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Inventory State Sync</div>
              <div className="mt-1">
                <StatusBadge tone="success" label="PostgreSQL Ledger" />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Live database stock synchronization with UI refresh.
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="text-xs text-muted-foreground">Customer Reviews Moderation</div>
              <div className="mt-1">
                <Badge variant="secondary">Architecture Preview</Badge>
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                Review approval workflow staged for storefront moderation.
              </div>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
