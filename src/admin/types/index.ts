/**
 * HV VERTEX Admin Portal - Unified Domain Type Definitions
 * Complete TypeScript interfaces for all admin operations, catalog, and persistence.
 */

// ============================================================================
// 1. User & Authentication Types
// ============================================================================

export type UserRole = "ADMIN" | "STAFF" | "CUSTOMER";
export type UserStatus = "ACTIVE" | "INACTIVE" | "SUSPENDED";

export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  name?: string | undefined;
  role: UserRole | string;
  status?: UserStatus | string | undefined;
  avatarUrl?: string | undefined;
  lastLoginAt?: string | undefined;
  createdAt?: string | undefined;
  phone?: string | undefined;
  mfaEnabled?: boolean | undefined;
  accountType?: string | undefined;
}

export interface LoginCredentials {
  email: string;
  password?: string;
}

export interface AuthResponse {
  success: boolean;
  user: AdminUser | null;
  token?: string;
  message?: string;
}

export interface HandoffValidationResult {
  valid: boolean;
  user?: AdminUser;
  reason?: string;
}

// ============================================================================
// 2. Product & Category Types
// ============================================================================

export interface ProductVariant {
  id: string;
  sku: string;
  name?: string;
  price?: number | null;
  stockQuantity?: number;
  inStock?: boolean;
  mrp?: number | null;
  packSize?: string;
  dimensions?: string;
  specifications?: Record<string, string>;
  attributes?: Record<string, string>;
  barcode?: string;
  partNumber?: string;
}

export interface ProductCategory {
  id: string;
  name: string;
  slug: string;
  icon?: string;
  tint?: string;
  description?: string;
  productsCount?: number;
  isActive?: boolean;
  isOfficial?: boolean;
  parentId?: string | null;
  children?: ProductCategory[];
  textOnly?: boolean;
  _count?: { products: number };
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  sku?: string | null;
  partNumber?: string | null;
  categoryId: string;
  categoryIds?: string[];
  category?: ProductCategory;
  subcategoryId?: string | null;
  subcategory?: { id?: string; name?: string; slug?: string; textOnly?: boolean } | null;
  brand?: string;
  price?: number | null;
  mrp?: number | null;
  stockQuantity?: number | null;
  inStock?: boolean;
  isOfficialCatalog?: boolean;
  isFixture?: boolean;
  isTestFixture?: boolean;
  isCompatibilityFixture?: boolean;
  isCustom?: boolean;
  imageUrl?: string | null;
  imageGallery?: string[];
  description?: string;
  technicalSpecs?: Record<string, string>;
  specs?: Record<string, any>;
  variants?: ProductVariant[];
  hsnCode?: string;
  hsn?: string;
  tag?: string | null;
  unit?: string;
  leadTime?: string;
  moq?: number;
  weightGrams?: number;
  datasheetUrl?: string;
  dimensions?: string;
  specificationFileName?: string | null;
  specificationFileData?: string | null;
  createdAt?: string;
  updatedAt?: string;
  isActive?: boolean;
  baseProductId?: string;
  variantId?: string;
  selectedVariantId?: string;
  selectedVariant?: ProductVariant;
  displayName?: string;
  isSizeListing?: boolean;
  referenceSlug?: string;
  rating?: number;
  reviews?: any;
  isTextOnly?: boolean;
}

export interface CatalogCounts {
  official: number;
  fixtures: number;
  custom: number;
  total: number;
  officialVariants: number;
  totalVariants: number;
}

export type CatalogScope = "official" | "all" | "fixtures" | "custom";

export interface ProductFilterParams {
  search?: string;
  q?: string;
  category?: string;
  subcategory?: string;
  stockStatus?: string;
  sort?: string;
  page?: number;
  limit?: number;
  officialOnly?: boolean;
  scope?: CatalogScope;
}

// ============================================================================
// 3. Inventory Types
// ============================================================================

export interface InventoryVariant extends ProductVariant {
  productId: string;
  productName: string;
  productSlug: string;
  categoryName: string;
  categorySlug?: string;
}

export interface StockAdjustment {
  variantId: string;
  newStock: number;
  reason?: string;
  operator?: string;
  timestamp?: string;
}

export interface InventorySettings {
  lowStockThreshold: number; // default: 50
  updatedAt?: string;
  updatedBy?: string;
}

export type StockMovementType =
  | "Stock Added"
  | "Stock Reduced"
  | "Stock Adjustment"
  | "Stock Correction";

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  variantId?: string | null;
  previousQuantity: number;
  newQuantity: number;
  quantityDifference: number; // e.g. +50 or -10
  movementType: StockMovementType;
  reason: string;
  operator: string;
  timestamp: string;
}


// ============================================================================
// 4. Order & Fulfillment Types
// ============================================================================

export type OrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PROCESSING"
  | "SHIPPED"
  | "DELIVERED"
  | "CANCELLED";

export type PaymentStatus =
  | "PENDING"
  | "PAID"
  | "FAILED"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED"
  | "PENDING (Mock Dev)"
  | "PAID (Mock Dev)"
  | string;

export interface OrderItem {
  id?: string;
  orderId?: string;
  productId?: string;
  productName: string;
  sku: string;
  variantId?: string;
  variantName?: string;
  quantity: number;
  unitPrice?: number;
  price?: number;
  lineTotal?: number;
  total?: number;
  packSize?: string;
  taxAmount?: number;
  gstRate?: number | string;
  variant?: any;
  product?: any;
}

export interface ShippingAddress {
  recipientName?: string;
  fullName?: string;
  company?: string;
  addressLine1?: string;
  addressLine2?: string;
  line1?: string;
  line2?: string;
  city: string;
  state: string;
  postalCode: string;
  country?: string;
  phone: string;
  gstin?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId?: string;
  customerId?: string;
  customerEmail?: string;
  customerName?: string;
  customerPhone?: string;
  shippingAddress: ShippingAddress;
  billingAddress?: ShippingAddress;
  items: OrderItem[];
  totalAmount: number;
  subtotal?: number;
  taxAmount?: number;
  taxTotal?: number;
  shippingAmount?: number;
  shippingFee?: number;
  discountAmount?: number;
  orderStatus: OrderStatus;
  status?: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: string;
  trackingNumber?: string;
  carrier?: string;
  notes?: string;
  deliveredAt?: string;
  refundAmount?: number | string;
  total?: number;
  reconciled?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export type CourierProvider = "Delhivery" | "Blue Dart";

export interface CourierManifestItem {
  orderId: string;
  orderNumber: string;
  orderDate: string;
  customerName: string;
  phone: string;
  shippingAddress: string;
  city: string;
  state: string;
  postalCode: string;
  productSummary: string;
  totalQuantity: number;
  paymentMethod: string;
  orderValue: number;
  isPrepaid: boolean;
  isValid: boolean;
  missingFields: string[];
  weightKg?: number | null;
}

export interface CourierManifest {
  manifestId: string;
  courier: CourierProvider;
  generatedAt: string;
  generatedBy: string;
  totalOrders: number;
  totalPackages: number;
  totalValue: number;
  items: CourierManifestItem[];
  consignor?: ConsignorSettings;
}


// ============================================================================
// 5. Payment & Reconciliations
// ============================================================================

export interface PaymentConfig {
  merchantUpiId: string;
  merchantName: string;
  upiEnabled: boolean;
  qrMode: "DYNAMIC" | "STATIC" | string;
  instructions?: string;
  staticQrImage?: string | null;
  staticQrImageUrl?: string | null;
  hasStaticQr?: boolean;
}

export interface PaymentTransaction {
  id: string;
  paymentId?: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerEmail?: string;
  amount: number;
  paymentMethod: string;
  paymentStatus: PaymentStatus;
  settlementRef?: string;
  failureReason?: string;
  timestamp: string;
}

export interface PaymentSummary {
  totalGrossVolume: number;
  paidVolume: number;
  pendingVolume: number;
  failedVolume: number;
  totalCount: number;
  paidCount: number;
  pendingCount: number;
  failedCount: number;
}

// ============================================================================
// 6. Quote & RFQ Types
// ============================================================================

export type RfqStatus = "UNDER_REVIEW" | "QUOTED" | "ACCEPTED" | "DECLINED" | string;

export interface QuoteRequest {
  id: string;
  rfqNumber: string;
  companyName: string;
  contactPerson: string;
  contactName?: string;
  email: string;
  phone: string;
  productName: string;
  productDetails?: string;
  quantity: number;
  targetPrice?: string | number;
  quotedPrice?: number;
  quotedAmount?: number;
  currency?: string;
  status: RfqStatus;
  deliveryDateRequested?: string;
  notes?: string;
  adminNotes?: string;
  createdAt: string;
  updatedAt?: string;
}

// ============================================================================
// 7. Discount & Coupon Types
// ============================================================================

export type CouponCategory = "regular" | "college" | "college_promotion" | "general_promotion" | "seasonal_sale" | string;
export type DiscountType = "percentage" | "fixed" | "free_shipping" | "free_gift" | string;
export type PromotionType = "limited_time_unlimited" | "one_time_per_customer" | "standard";
export type DurationPreset = "1_day" | "7_days" | "15_days" | "30_days" | "3_months" | "6_months" | "custom";

export interface Coupon {
  id: string;
  code: string;
  name?: string;
  campaignName: string;
  category: CouponCategory;
  promotionType?: PromotionType | string;
  durationPreset?: DurationPreset | string;
  isUnlimited?: boolean;
  subType?: string;
  typeLabel?: string;
  status: "active" | "inactive" | "expired" | "scheduled" | string;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountAmount?: number;
  minOrderAmount?: number;
  totalUsageLimit?: number;
  totalUsesLimit?: number;
  usageLimitPerCustomer?: number;
  perCustomerLimit?: number;
  timesUsed: number;
  validFrom?: string;
  validUntil?: string;
  startDate?: string;
  expiryDate?: string;
  remainingValidity?: string;
  allowedCategories?: string[];
  eligibleCategories?: string[];
  eligibleProducts?: string[];
  recipientName?: string | null;
  recipientAddress?: string | null;
  collegeName?: string;
  collegeId?: string;
  collegeAddress?: string | null;
  studentDomain?: string;
  freeProductName?: string;
  freeProductSku?: string;
  maxFreeUnits?: number;
  description?: string;
  createdAt: string;
  updatedAt?: string;
}

// ============================================================================
// 8. Replacement Types (HV VERTEX Replacement-Only Policy)
// ============================================================================

export type ReplacementStatus =
  | "PENDING"
  | "APPROVED"
  | "REPLACED"
  | "REJECTED"
  | "REFUNDED"
  | "PROCESSING"
  | "DISPATCHED"
  | "DELIVERED"
  | "CANCELLED"
  | "PENDING_REVIEW"
  | "IN_REVIEW"
  | "APPROVED_FOR_DISPATCH";

export interface ReplacementEvidenceItem {
  id: string;
  claimId: string;
  originalName: string;
  mimeType: string;
  fileSizeBytes: number;
  uploadedAt: string;
  hasStoredFile?: boolean;
}

export interface ReplacementRequest {
  id: string;
  claimId?: string;
  orderNumber: string;
  orderId?: string;
  orderItemId?: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  companyName?: string | null;
  productName?: string;
  variantName?: string | null;
  sku?: string | null;
  packSize?: string | null;
  quantity?: number;
  orderedQuantity?: number | null;
  reason: string;
  description?: string;
  damageDescription?: string;
  status: ReplacementStatus | string;
  resolutionType?: string | null;
  deliveryDate?: string | null;
  isWithinWindow?: boolean;
  evidence?: ReplacementEvidenceItem[];
  photos?: string[];
  replacementId?: string | null;
  replacementStatus?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  dispatchedAt?: string | null;
  deliveredAt?: string | null;
  requestedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  adminNotes?: string | null;
  resolutionNotes?: string | null;
  resolvedAt?: string | null;
}

// ============================================================================
// 9. Customer & User Directory Types
// ============================================================================

export interface Customer {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  customerType: "INDIVIDUAL" | "B2B";
  companyName?: string;
  gstin?: string;
  isGstinVerified?: boolean;
  ordersCount: number;
  totalSpent: number;
  createdAt: string;
  isActive?: boolean;
}

// ============================================================================
// 10. Review, Message & Newsletter Types
// ============================================================================

export interface Review {
  id: string;
  productId: string;
  productName: string;
  customerName: string;
  rating: number;
  title?: string;
  comment: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | string;
  moderatorNotes?: string;
  createdAt: string;
}

export interface MessageReply {
  text: string;
  sentAt: string;
}

export interface Message {
  id: string;
  name: string;
  email: string;
  phone?: string;
  company?: string;
  subject: string;
  message: string;
  status: "NEW" | "IN_REVIEW" | "RESOLVED" | "REPLIED" | string;
  adminNotes?: string;
  reply?: MessageReply;
  createdAt: string;
}

export interface NewsletterSubscriber {
  id: string;
  email: string;
  isActive: boolean;
  createdAt: string;
}

// ============================================================================
// 11. Audit Log & System Diagnostics Types
// ============================================================================

export interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  userEmail: string;
  userName: string;
  details?: Record<string, unknown>;
  timestamp: string;
}

export interface SystemHealth {
  status: "HEALTHY" | "DEGRADED" | "OFFLINE";
  mode: string;
  uptime: number;
  storageUsageBytes?: number;
  lastSyncTimestamp?: string;
  database?: string;
  checks?: Record<string, boolean>;
}

// ============================================================================
// 12. Pagination & Store Persistence
// ============================================================================


export interface ProductCsvRow {
  name: string;
  sku: string;
  category: string;
  subcategory?: string | undefined;
  price: number;
  mrp?: number | undefined;
  stock: number;
  description?: string | undefined;
  hsnCode?: string | undefined;
  brand?: string | undefined;
  unit?: string | undefined;
}

export interface CsvImportRowResult {
  rowNumber: number;
  data: Partial<ProductCsvRow>;
  isValid: boolean;
  errors: string[];
  isDuplicateSku: boolean;
  existingProduct?: Product | undefined;
}

export interface CsvImportSummary {
  totalRows: number;
  validRows: CsvImportRowResult[];
  invalidRows: CsvImportRowResult[];
  duplicateSkuRows: CsvImportRowResult[];
}

export interface PaginationInfo {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export interface PaginatedProductsResponse {
  success: boolean;
  count: number;
  products: Product[];
  pagination: PaginationInfo;
  counts: CatalogCounts;
}

export interface ConsignorSettings {
  companyName: string;
  warehouseAddress: string;
  gstin?: string;
  phone: string;
  contactEmail: string;
  defaultPackageWeightKg?: number | null;
}

export interface AdminStoreState {
  _catalogSyncVersion: string;
  categories: ProductCategory[];
  products: Product[];
  orders: Order[];
  users: any;
  auditLogs: AuditLog[];
  quotes: QuoteRequest[];
  coupons: Coupon[];
  messages: Message[];
  reviews: Review[];
  replacements: ReplacementRequest[];
  newsletter: NewsletterSubscriber[];
  paymentConfig: PaymentConfig;
  inventorySettings?: InventorySettings;
  stockMovements?: StockMovement[];
  consignorSettings?: ConsignorSettings;
}

