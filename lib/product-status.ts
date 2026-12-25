export type ProductStatus =
  | "BINH_THUONG"
  | "CANH_BAO"
  | "BAO_LAI"
  | "DA_BAO"
  | "LOI";

type ProductStatusInput = {
  manufactureDate: string | null;
  expiryDate: string | null;
  reminderDate: string | null;
  alertSent: boolean;
  thresholdPercent: number;
};

export type ProductStatusResult = {
  status: ProductStatus;
  percentRemaining: number | null;
};

const VIETNAM_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function getVietnamToday(): string {
  const parts = VIETNAM_DATE_FORMATTER.formatToParts(new Date());

  const year = parts.find(
    (part) => part.type === "year"
  )?.value;

  const month = parts.find(
    (part) => part.type === "month"
  )?.value;

  const day = parts.find(
    (part) => part.type === "day"
  )?.value;

  return `${year}-${month}-${day}`;
}

function parseDateOnly(
  value: string | null
): number | null {
  if (!value) {
    return null;
  }

  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})$/
  );

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const timestamp = Date.UTC(
    year,
    month - 1,
    day
  );

  if (!Number.isFinite(timestamp)) {
    return null;
  }

  return timestamp;
}

export function calculateExpiryPercent(
  manufactureDate: string | null,
  expiryDate: string | null,
  today = getVietnamToday()
): number | null {
  const manufacture =
    parseDateOnly(manufactureDate);

  const expiry = parseDateOnly(expiryDate);

  const current = parseDateOnly(today);

  if (
    manufacture === null ||
    expiry === null ||
    current === null
  ) {
    return null;
  }

  const totalLifetime = expiry - manufacture;

  if (totalLifetime <= 0) {
    return null;
  }

  const remaining = expiry - current;

  const rawPercent =
    (remaining / totalLifetime) * 100;

  const clampedPercent = Math.max(
    0,
    Math.min(100, rawPercent)
  );

  return Math.round(clampedPercent * 100) / 100;
}


/** First Vietnam calendar date on which remaining shelf-life percentage
 * becomes <= the owner's configured threshold. Uses date-only UTC arithmetic. */
export function calculateThresholdDate(
  manufactureDate: string | null,
  expiryDate: string | null,
  thresholdPercent: number
): string | null {
  const manufacture = parseDateOnly(manufactureDate);
  const expiry = parseDateOnly(expiryDate);
  if (manufacture === null || expiry === null || expiry <= manufacture) return null;
  if (!Number.isFinite(thresholdPercent) || thresholdPercent < 0 || thresholdPercent > 100) return null;
  const totalDays = (expiry - manufacture) / 86400000;
  const elapsedDays = Math.ceil(totalDays * (1 - thresholdPercent / 100));
  const target = new Date(manufacture + elapsedDays * 86400000);
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth()+1).padStart(2,'0')}-${String(target.getUTCDate()).padStart(2,'0')}`;
}

export function getProductStatus(
  input: ProductStatusInput,
  today = getVietnamToday()
): ProductStatusResult {

  const percentRemaining =
    calculateExpiryPercent(
      input.manufactureDate,
      input.expiryDate,
      today
    );

  // =========================
  // ƯU TIÊN NGÀY BÁO LẠI
  // =========================

  if (input.reminderDate) {
    if (input.alertSent) {
      return {
        status: "DA_BAO",
        percentRemaining,
      };
    }

    if (input.reminderDate < today) {
      return {
        status: "LOI",
        percentRemaining,
      };
    }

    return {
      status: "BAO_LAI",
      percentRemaining,
    };
  }

  // =========================
  // KHÔNG CÓ NGÀY BÁO LẠI
  // =========================

  if (input.alertSent) {
    return {
      status: "DA_BAO",
      percentRemaining,
    };
  }

  if (
    percentRemaining !== null &&
    percentRemaining <= input.thresholdPercent
  ) {
    return {
      status: "CANH_BAO",
      percentRemaining,
    };
  }

  return {
    status: "BINH_THUONG",
    percentRemaining,
  };
}

export type TodayNotificationInput = {
  id: string;
  status: ProductStatus;
  expiryDate: string | null;
  thresholdDate: string | null;
  alertSent: boolean;
  alertedToday: boolean;
};

export type TodayNotificationResult = {
  showInToday: boolean;
  reason: string | null;
};

/**
 * Determines whether a product belongs in the "Hôm nay" (Today) notification
 * list and what reason label to show:
 * - If HSD === today (n): ALWAYS show with "Sản phẩm đã hết hạn sử dụng"
 *   (even if it was already alerted on an earlier day).
 * - If an alert was sent TODAY (n): show with "Đã gửi cảnh báo hôm nay".
 * - If already alerted on a previous day (n-1 or earlier) and HSD !== today:
 *   do NOT show again on day n / n+1.
 * - Otherwise show when unalerted and below threshold / hits threshold today.
 */
export function evaluateTodayNotification(
  input: TodayNotificationInput,
  today = getVietnamToday()
): TodayNotificationResult {
  // HSD = n: always re-surface with expired note, even if already reported earlier.
  if (input.expiryDate && input.expiryDate === today) {
    return {
      showInToday: true,
      reason: "Sản phẩm đã hết hạn sử dụng",
    };
  }

  // Sent email today (n): show in today's notification list.
  if (input.alertedToday) {
    return {
      showInToday: true,
      reason: "Đã gửi cảnh báo hôm nay",
    };
  }

  // Already reported on n-1 (or earlier): suppress until HSD === today.
  if (input.alertSent) {
    return {
      showInToday: false,
      reason: null,
    };
  }

  // Unalerted and currently in warning state with future expiry date.
  if (
    input.status === "CANH_BAO" &&
    Boolean(input.expiryDate) &&
    input.expiryDate! > today
  ) {
    return {
      showInToday: true,
      reason: "Dưới ngưỡng, cần kiểm tra",
    };
  }

  // Unalerted and reaches threshold exactly today.
  if (input.thresholdDate === today) {
    return {
      showInToday: true,
      reason: "Chạm ngưỡng báo date hôm nay",
    };
  }

  return {
    showInToday: false,
    reason: null,
  };
}