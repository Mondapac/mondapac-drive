-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Paid routing usage (package 81, Hassan follow-up of package 80): the elements of Google's route
-- matrix that dispatch's ranking used per Market, calendar month (UTC) and provider. The monthly
-- cap (`dispatch.smart.eta.googleMonthlyCap`) is taken by one conditional increment of this row,
-- so it holds across API processes and restarts. Counts only: no position, no courier.

-- CreateTable
CREATE TABLE "dispatch"."routing_usage" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "month" CHAR(7) NOT NULL,
    "provider" VARCHAR(16) NOT NULL,
    "elements" INTEGER NOT NULL,

    CONSTRAINT "routing_usage_pkey" PRIMARY KEY ("market_id","tenant_id","month","provider")
);

-- Hand-written: value checks that mirror the domain.
ALTER TABLE "dispatch"."routing_usage"
  ADD CONSTRAINT "routing_usage_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "routing_usage_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "routing_usage_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT "routing_usage_provider_check" CHECK ("provider" IN ('google')),
  ADD CONSTRAINT "routing_usage_elements_check" CHECK ("elements" >= 0);

-- Grants (database-designer): a month's row is added once and only its count goes up.
GRANT SELECT, INSERT ON TABLE "dispatch"."routing_usage" TO "drive_app";
GRANT UPDATE ("elements") ON TABLE "dispatch"."routing_usage" TO "drive_app";
