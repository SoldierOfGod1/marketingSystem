// A caller matching on `.name` must see the class name, not "Error".
import { describe, it, expect } from "vitest";
import { StayError } from "../../src/domain/dates";
import { QuoteError } from "../../src/domain/quote";
import {
  DatesTakenError, PropertyNotFoundError, GuestDetailsError, BookingNotFoundError,
  BookingNotHeldError, PaymentAlreadyExistsError,
} from "../../src/domain/booking";
import { PaystackConfigError } from "../../src/payments/paystack";
import { HostNotFoundError } from "../../src/payments/webhook";
import { ClaimError } from "../../src/domain/resilience";
import { EvidenceError } from "../../src/domain/evidence";
import { PropertyNotFoundForClaimsError } from "../../src/domain/claims";
import { SearchFilterError } from "../../src/domain/search";

const ERRORS: [string, new (message: string) => Error][] = [
  ["StayError", StayError],
  ["QuoteError", QuoteError],
  ["DatesTakenError", DatesTakenError],
  ["PropertyNotFoundError", PropertyNotFoundError],
  ["GuestDetailsError", GuestDetailsError],
  ["BookingNotFoundError", BookingNotFoundError],
  ["BookingNotHeldError", BookingNotHeldError],
  ["PaymentAlreadyExistsError", PaymentAlreadyExistsError],
  ["PaystackConfigError", PaystackConfigError],
  ["HostNotFoundError", HostNotFoundError],
  ["ClaimError", ClaimError],
  ["EvidenceError", EvidenceError],
  ["PropertyNotFoundForClaimsError", PropertyNotFoundForClaimsError],
  ["SearchFilterError", SearchFilterError],
];

describe("error classes set .name", () => {
  it.each(ERRORS)("%s", (name, ErrorClass) => {
    const err = new ErrorClass("boom");
    expect(err.name).toBe(name);
    expect(err.message).toBe("boom");
    expect(err).toBeInstanceOf(Error);
  });
});
