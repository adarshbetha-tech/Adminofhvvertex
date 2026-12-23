import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import React from "react";
import {
  StatusBadge,
  getStatusBadgeTone,
  formatStatusLabel,
  DataTable,
  PageHeader,
  StatCard,
  FilterBar,
  EmptyState,
  ErrorState,
  ConfirmDialog,
  type AdminColumnDef,
} from "@/admin/components/ui";

interface SampleRow {
  id: string;
  name: string;
  amount: number;
  status: string;
}

const columns: AdminColumnDef<SampleRow>[] = [
  {
    accessorKey: "name",
    header: "Name",
    cell: (ctx) => ctx.getValue(),
  },
  {
    accessorKey: "amount",
    header: "Amount",
    cell: (ctx) => `₹${ctx.getValue()}`,
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: (ctx) => <StatusBadge status={String(ctx.getValue())} />,
  },
];

const rows: SampleRow[] = [
  { id: "1", name: "Bolt M6", amount: 100, status: "PAID" },
  { id: "2", name: "Anchor M8", amount: 25, status: "PENDING" },
  { id: "3", name: "Hex Nut", amount: 50, status: "CANCELLED" },
];

describe("HV VERTEX — Admin Phase 1B Shared Components", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe("StatusBadge mapping", () => {
    it("maps operational, order, payment, and inventory statuses to consistent tones", () => {
      expect(getStatusBadgeTone("PAID")).toBe("success");
      expect(getStatusBadgeTone("DELIVERED")).toBe("success");
      expect(getStatusBadgeTone("ACTIVE")).toBe("success");
      expect(getStatusBadgeTone("PENDING")).toBe("warning");
      expect(getStatusBadgeTone("LOW_STOCK")).toBe("warning");
      expect(getStatusBadgeTone("PARTIALLY_PAID")).toBe("warning");
      expect(getStatusBadgeTone("REVIEW_REQUIRED")).toBe("warning");
      expect(getStatusBadgeTone("SHIPPED")).toBe("info");
      expect(getStatusBadgeTone("PROCESSING")).toBe("info");
      expect(getStatusBadgeTone("FAILED")).toBe("danger");
      expect(getStatusBadgeTone("CANCELLED")).toBe("danger");
      expect(getStatusBadgeTone("OUT_OF_STOCK")).toBe("danger");
      expect(getStatusBadgeTone("AMOUNT_MISMATCH")).toBe("danger");
      expect(getStatusBadgeTone("REFUNDED")).toBe("danger");
      expect(getStatusBadgeTone("INACTIVE")).toBe("neutral");
      expect(getStatusBadgeTone("UNKNOWN_STATE")).toBe("neutral");

      expect(formatStatusLabel("OUT_OF_STOCK")).toBe("Out Of Stock");
      expect(formatStatusLabel("PAID")).toBe("Paid");
    });

    it("renders StatusBadge with normalized data-status, data-tone, and accessible label", () => {
      render(
        <div>
          <StatusBadge status="PAID" testId="badge-paid" />
          <StatusBadge status="PENDING" testId="badge-pending" />
          <StatusBadge status="FAILED" testId="badge-failed" />
          <StatusBadge status="SHIPPED" testId="badge-shipped" />
        </div>,
      );

      expect(screen.getByTestId("badge-paid")).toHaveAttribute("data-tone", "success");
      expect(screen.getByTestId("badge-paid")).toHaveTextContent("Paid");
      expect(screen.getByTestId("badge-pending")).toHaveAttribute("data-tone", "warning");
      expect(screen.getByTestId("badge-failed")).toHaveAttribute("data-tone", "danger");
      expect(screen.getByTestId("badge-shipped")).toHaveAttribute("data-tone", "info");
    });
  });

  describe("DataTable states & interactions", () => {
    it("renders skeleton rows during loading state", () => {
      render(
        <DataTable
          columns={columns}
          data={[]}
          loading={true}
          skeletonRows={4}
          testId="dt-loading"
        />,
      );

      const loadingBody = screen.getByTestId("dt-loading-loading");
      expect(loadingBody).toHaveAttribute("aria-busy", "true");
      expect(loadingBody.querySelectorAll("tr")).toHaveLength(4);
    });

    it("renders empty state with optional Clear Filters action", () => {
      const onClear = vi.fn();
      render(
        <DataTable
          columns={columns}
          data={[]}
          emptyTitle="No orders found"
          emptyDescription="No matching orders."
          onClearFilters={onClear}
          testId="dt-empty"
        />,
      );

      expect(screen.getByTestId("dt-empty-empty")).toHaveTextContent("No orders found");
      fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
      expect(onClear).toHaveBeenCalledTimes(1);
    });

    it("renders inline ErrorState and triggers Retry callback", () => {
      const onRetry = vi.fn();
      render(
        <DataTable
          columns={columns}
          data={rows}
          error="Service temporarily unavailable"
          onRetry={onRetry}
          testId="dt-error"
        />,
      );

      const errEl = screen.getByTestId("dt-error-error");
      expect(errEl).toHaveAttribute("role", "alert");
      expect(errEl).toHaveTextContent("Service temporarily unavailable");
      fireEvent.click(screen.getByTestId("dt-error-retry"));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it("supports TanStack Table v9 sorting, density toggle, and server pagination", () => {
      const onPageChange = vi.fn();
      const onPageSizeChange = vi.fn();
      render(
        <DataTable
          columns={columns}
          data={rows}
          pagination={{ page: 1, limit: 10, totalItems: 25, totalPages: 3 }}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          testId="dt-main"
        />,
      );

      const dt = screen.getByTestId("dt-main");
      expect(dt).toHaveAttribute("data-density", "comfortable");

      // Density toggle
      fireEvent.click(screen.getByTestId("dt-main-density-toggle"));
      expect(dt).toHaveAttribute("data-density", "compact");

      // Sort by Name ascending
      fireEvent.click(screen.getByRole("button", { name: "Name" }));
      const bodyRows = dt.querySelectorAll("tbody tr");
      expect(bodyRows[0]).toHaveTextContent("Anchor M8");

      // Pagination next page
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      expect(onPageChange).toHaveBeenCalledWith(2);

      // Page size change
      fireEvent.change(screen.getByLabelText("Rows per page"), { target: { value: "20" } });
      expect(onPageSizeChange).toHaveBeenCalledWith(20);
    });
  });

  describe("PageHeader, StatCard, FilterBar & ConfirmDialog", () => {
    it("renders PageHeader, StatCard, and FilterBar cleanly", () => {
      const onSearch = vi.fn();
      const onClear = vi.fn();
      render(
        <div>
          <PageHeader title="Orders" description="Manage customer orders." />
          <StatCard
            label="Revenue"
            value="₹1,200"
            change="+12%"
            changeTone="positive"
            sparkline={[10, 20, 15, 30]}
          />
          <FilterBar
            searchValue="test"
            onSearchChange={onSearch}
            hasActiveFilters
            onClearFilters={onClear}
          />
        </div>,
      );

      expect(screen.getByRole("heading", { name: "Orders" })).toBeInTheDocument();
      expect(screen.getByText("₹1,200")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
      expect(onClear).toHaveBeenCalledTimes(1);
    });

    it("renders ConfirmDialog and invokes onConfirm", () => {
      const onConfirm = vi.fn();
      render(
        <ConfirmDialog
          open={true}
          onOpenChange={vi.fn()}
          title="Delete item"
          description="Are you sure?"
          variant="destructive"
          onConfirm={onConfirm}
          confirmTestId="confirm-delete"
        />,
      );

      expect(screen.getByRole("heading", { name: "Delete item" })).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("confirm-delete"));
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
  });

  describe("Standalone FilterBar, EmptyState, and ErrorState", () => {
    it("renders FilterBar search input, inline clear button, filters, and actions slots", () => {
      const onSearchChange = vi.fn();
      const onClearFilters = vi.fn();
      render(
        <FilterBar
          searchValue="M4 screw"
          onSearchChange={onSearchChange}
          searchPlaceholder="Find items..."
          searchLabel="Search items"
          searchTestId="custom-search-input"
          hasActiveFilters={true}
          onClearFilters={onClearFilters}
          filters={
            <select aria-label="Status filter">
              <option value="all">All</option>
            </select>
          }
          actions={<button type="button">Export</button>}
        />,
      );

      const input = screen.getByTestId("custom-search-input") as HTMLInputElement;
      expect(input).toHaveValue("M4 screw");
      expect(screen.getByLabelText("Status filter")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();

      fireEvent.change(input, { target: { value: "ESP32" } });
      expect(onSearchChange).toHaveBeenCalledWith("ESP32");

      fireEvent.click(screen.getByLabelText("Clear search"));
      expect(onSearchChange).toHaveBeenCalledWith("");

      fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
      expect(onClearFilters).toHaveBeenCalledTimes(1);
    });

    it("renders standalone EmptyState with title, description, clear button, and custom action", () => {
      const onClear = vi.fn();
      render(
        <EmptyState
          title="No matching RFQs"
          description="Try a different keyword."
          onClearFilters={onClear}
          clearLabel="Reset"
          action={<button type="button">Create Item</button>}
          testId="standalone-empty"
        />,
      );

      const empty = screen.getByTestId("standalone-empty");
      expect(empty).toHaveAttribute("role", "status");
      expect(empty).toHaveTextContent("No matching RFQs");
      expect(empty).toHaveTextContent("Try a different keyword.");
      expect(screen.getByRole("button", { name: "Create Item" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Reset" }));
      expect(onClear).toHaveBeenCalledTimes(1);
    });

    it("renders standalone ErrorState in default and compact modes with Retry callback", () => {
      const onRetry = vi.fn();
      const { rerender } = render(
        <ErrorState
          title="Failed to load orders."
          message="Network timeout."
          onRetry={onRetry}
          retryLabel="Try Again"
          testId="standalone-error"
          retryTestId="standalone-retry"
        />,
      );

      const errBanner = screen.getByTestId("standalone-error");
      expect(errBanner).toHaveAttribute("role", "alert");
      expect(errBanner).toHaveTextContent("Failed to load orders.");
      expect(errBanner).toHaveTextContent("Network timeout.");

      fireEvent.click(screen.getByTestId("standalone-retry"));
      expect(onRetry).toHaveBeenCalledTimes(1);

      rerender(
        <ErrorState
          compact
          title="Compact error"
          message="Retry needed."
          testId="standalone-error-compact"
        />,
      );
      expect(screen.getByTestId("standalone-error-compact")).toHaveTextContent("Compact error");
    });
  });
});
