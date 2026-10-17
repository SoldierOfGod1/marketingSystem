import { boolean, date, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Mirrors migrations/0001_initial.sql, which is the source of truth for constraints
// (notably the no_overlap exclusion constraint, which Drizzle cannot express).
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const hosts = pgTable("hosts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  bankName: text("bank_name"),
  bankAccount: text("bank_account"),
  createdAt: createdAt(),
});

export const properties = pgTable("properties", {
  id: text("id").primaryKey(),
  hostId: text("host_id").notNull().references(() => hosts.id),
  name: text("name").notNull(),
  suburb: text("suburb").notNull(),
  baseRateCents: integer("base_rate_cents").notNull(),
  cleaningFeeCents: integer("cleaning_fee_cents").notNull().default(0),
  minNights: integer("min_nights").notNull().default(1),
  maxGuests: integer("max_guests").notNull(),
  active: boolean("active").notNull().default(true),
  // Resilience claims. Nullable on purpose: null is "never stated", false is
  // "stated absent". The CHECKs and the evidence-superseding trigger live in
  // the migration; Drizzle cannot express them.
  backupPowerKind: text("backup_power_kind"),
  backupPowerScope: text("backup_power_scope"),
  backupPowerHours: integer("backup_power_hours"),
  fibreDownMbps: integer("fibre_down_mbps"),
  routerOnBackup: boolean("router_on_backup"),
  securityArmedResponse: boolean("security_armed_response"),
  securityElectricFence: boolean("security_electric_fence"),
  securityGated: boolean("security_gated"),
  securitySecureParking: boolean("security_secure_parking"),
  createdAt: createdAt(),
});

export const propertyRates = pgTable("property_rates", {
  id: text("id").primaryKey(),
  propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on").notNull(),
  rateCents: integer("rate_cents").notNull(),
  minNights: integer("min_nights"),
});

export const bookings = pgTable("bookings", {
  id: text("id").primaryKey(),
  propertyId: text("property_id").notNull().references(() => properties.id),
  guestName: text("guest_name").notNull(),
  guestEmail: text("guest_email").notNull(),
  guestPhone: text("guest_phone").notNull(),
  checkIn: date("check_in").notNull(),
  checkOut: date("check_out").notNull(),
  guests: integer("guests").notNull(),
  nightlyCents: integer("nightly_cents").notNull().default(0),
  feesCents: integer("fees_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull(),
  status: text("status").notNull(),
  heldUntil: timestamp("held_until", { withTimezone: true }),
  createdAt: createdAt(),
});

export const payments = pgTable("payments", {
  id: text("id").primaryKey(),
  bookingId: text("booking_id").notNull().references(() => bookings.id),
  reference: text("reference").notNull().unique(),
  amountCents: integer("amount_cents").notNull(),
  status: text("status").notNull(),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const payouts = pgTable("payouts", {
  id: text("id").primaryKey(),
  bookingId: text("booking_id").notNull().unique().references(() => bookings.id),
  hostId: text("host_id").notNull().references(() => hosts.id),
  grossCents: integer("gross_cents").notNull(),
  commissionCents: integer("commission_cents").notNull(),
  netCents: integer("net_cents").notNull(),
  status: text("status").notNull(),
  dueAfter: date("due_after").notNull(),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  reference: text("reference"),
});

export const webhookEvents = pgTable("webhook_events", {
  eventId: text("event_id").primaryKey(),
  kind: text("kind").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

export const propertyEvidence = pgTable("property_evidence", {
  id: text("id").primaryKey(),
  propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  claim: text("claim").notNull(),
  fileKey: text("file_key").notNull(),
  note: text("note"),
  status: text("status").notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedBy: text("reviewed_by"),
  rejectReason: text("reject_reason"),
});
