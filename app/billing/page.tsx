"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAppAccount } from "@/components/AppAccountProvider";
import RouteGuard from "@/components/RouteGuard";
import { FlowexBrand } from "@/components/FlowexBrand";
import { FlowexAppShell } from "@/components/FlowexAppShell";
import { createClient } from "@/lib/supabase/client";

function BillingPageContent() {
  const { plan, billingInterval } = useAppAccount();
  const [supabase] = useState(() => createClient());
  const [billingAction, setBillingAction] = useState<"update_payment_method" | "customer_portal" | null>(null);
  const [billingError, setBillingError] = useState("");
  const searchParams = useSearchParams();



  const hasPremiumAccess =
    plan === "trial" || plan === "pro";

  const fromLeadCapture =
    searchParams.get("from") === "lead-capture";

  const returnPath =
    fromLeadCapture
      ? "/lead-capture/dashboard"
      : hasPremiumAccess
        ? "/dashboard"
        : "/home";

  const planName =
    plan === "trial"
      ? "Flowex Pro Trial"
      : plan === "pro"
        ? "Flowex Pro"
        : "Free";

  const status =
    plan === "trial"
      ? "Trial Active"
      : plan === "pro"
        ? "Active"
        : "No Active Plan";

  const nextBillingDate =
    plan === "trial"
      ? "After 3-day trial"
      : plan === "pro"
        ? "Sep 9, 2026"
        : "—";

  const billingCycle =
    hasPremiumAccess
      ? billingInterval === "annual"
        ? "Annual"
        : billingInterval === "monthly"
          ? "Monthly"
          : "—"
      : "—";

  const openLemonSqueezy = async (
    action: "update_payment_method" | "customer_portal"
  ) => {
    setBillingError("");
    setBillingAction(action);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error("Please sign in again to manage billing.");
      }
      const response = await fetch("/api/billing/portal", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.url !== "string") {
        throw new Error(data.error || "Could not open Lemon Squeezy billing.");
      }
      window.location.assign(data.url);
    } catch (error) {
      setBillingError(error instanceof Error ? error.message : "Could not open Lemon Squeezy billing.");
      setBillingAction(null);
    }
  };


  return (
    <RouteGuard access="signed-in">
      <main className="min-h-screen bg-background text-foreground transition-colors duration-300 app-dark:bg-surface app-dark:text-gray-100">
      <FlowexAppShell />

      {/* NAVBAR */}

      <header className="border-b border-border-subtle/70 bg-white/90 backdrop-blur-xl transition-colors duration-300 app-dark:border-border-subtle/80 app-dark:bg-surface">

        <div className="mx-auto flex h-[68px] max-w-7xl items-center justify-between px-6 lg:px-8">

          <Link href={returnPath}>
            <FlowexBrand priority />
          </Link>

          <Link
            href={returnPath}
            className="rounded-xl border border-border-subtle bg-white px-4 py-2 text-sm font-semibold text-muted transition hover:bg-gray-50 app-dark:border-border-subtle app-dark:bg-surface app-dark:text-muted app-dark:hover:bg-surface"
          >
            Back
          </Link>

        </div>

      </header>

      {/* CONTENT */}

      <section className="px-4 py-10 sm:px-6 lg:px-8">

        <div className="mx-auto max-w-4xl">

          <div>

            <p className="text-sm font-semibold text-brand-primary app-dark:text-brand-primary">
              BILLING
            </p>

            <h1 className="mt-2 text-3xl font-black sm:text-4xl app-dark:text-gray-100">
              Plan & Billing
            </h1>

            <p className="mt-2 text-gray-500 app-dark:text-muted">
              Manage your Flowex subscription and payment details.
            </p>

          </div>

          {/* CURRENT PLAN */}

          <div className="flowex-premium-surface mt-8 rounded-[28px] border border-border-subtle p-6 shadow-sm transition-colors duration-300 sm:p-8 app-dark:border-border-subtle">

            <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-start">

              <div>

                <p className="text-sm font-semibold text-gray-500 app-dark:text-muted">
                  CURRENT PLAN
                </p>

                <h2 className="mt-2 text-2xl font-bold app-dark:text-gray-100">
                  {planName}
                </h2>

                <p className="mt-2 text-sm text-gray-500 app-dark:text-muted">
                  Everything you need to automate your lead capture.
                </p>

              </div>

              <div className="sm:text-right">

                {hasPremiumAccess ? (
                  <div className="flex items-end gap-2 sm:justify-end">

                    <span className="text-4xl font-black app-dark:text-gray-100">
                      {billingInterval === "annual" ? "$120" : "$15"}
                    </span>

                    <span className="pb-1 text-sm text-gray-500 app-dark:text-muted">
                      /{billingInterval === "annual" ? "year" : "month"}
                    </span>

                  </div>
                ) : (
                  <div className="flex items-end gap-2 sm:justify-end">

                    <span className="text-4xl font-black app-dark:text-gray-100">
                      $0
                    </span>

                    <span className="pb-1 text-sm text-gray-500 app-dark:text-muted">
                      /month
                    </span>

                  </div>
                )}

              </div>

            </div>

            <div className="mt-7 grid gap-4 sm:grid-cols-3">

              <div className="rounded-2xl bg-gray-50 p-4 app-dark:bg-surface">

                <p className="text-xs text-muted app-dark:text-slate-500">
                  Status
                </p>

                <p
                  className={`mt-2 font-semibold ${
                    plan === "free"
                      ? "text-gray-500 app-dark:text-muted"
                      : "text-brand-primary app-dark:text-brand-primary"
                  }`}
                >
                  {status}
                </p>

              </div>

              <div className="rounded-2xl bg-gray-50 p-4 app-dark:bg-surface">

                <p className="text-xs text-muted app-dark:text-slate-500">
                  Next Billing Date
                </p>

                <p className="mt-2 font-semibold app-dark:text-gray-100">
                  {nextBillingDate}
                </p>

              </div>

              <div className="rounded-2xl bg-gray-50 p-4 app-dark:bg-surface">

                <p className="text-xs text-muted app-dark:text-slate-500">
                  Billing Cycle
                </p>

                <p className="mt-2 font-semibold app-dark:text-gray-100">
                  {billingCycle}
                </p>

              </div>

            </div>

            {plan === "free" ? (
              <Link
                href={fromLeadCapture ? "/upgrade?from=lead-capture" : "/upgrade"}
                className="mt-7 inline-flex rounded-xl bg-brand-primary    px-6 py-3 text-sm font-semibold text-gray-100 shadow-sm transition hover:-translate-y-0.5"
              >
                Manage Subscription
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => void openLemonSqueezy("customer_portal")}
                disabled={billingAction !== null}
                className="flowex-primary-button mt-7 rounded-xl px-6 py-3 text-sm font-semibold text-white transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {billingAction === "customer_portal" ? "Opening..." : "Manage Subscription"}
              </button>
            )}

          </div>

          {/* PAYMENT METHOD */}

          <div className="mt-6 rounded-[28px] border border-border-subtle bg-white p-6 shadow-sm transition-colors duration-300 sm:p-8 app-dark:border-border-subtle app-dark:bg-surface">

            <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">

              <div>

                <h2 className="text-xl font-bold app-dark:text-gray-100">
                  Payment Method
                </h2>

                <p className="mt-1 text-sm text-gray-500 app-dark:text-muted">
                  Card used for your Flowex subscription.
                </p>

              </div>

              <button
                type="button"
                onClick={() => void openLemonSqueezy("update_payment_method")}
                disabled={!hasPremiumAccess || billingAction !== null}
                className="flowex-primary-button rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-60"
              >
                {billingAction === "update_payment_method" ? "Opening..." : "Update Card"}
              </button>

            </div>

            {hasPremiumAccess ? (
              <div className="mt-6 flex items-center gap-4 rounded-2xl bg-gray-50 p-4 app-dark:bg-surface">

                <div className="flex h-11 w-16 items-center justify-center rounded-lg bg-white text-sm font-bold shadow-sm app-dark:bg-surface app-dark:text-gray-100">
                  VISA
                </div>

                <div>

                  <p className="font-semibold app-dark:text-gray-100">
                    •••• •••• •••• 4242
                  </p>

                  <p className="mt-1 text-xs text-muted app-dark:text-slate-500">
                    Expires 08/29
                  </p>

                </div>

              </div>
            ) : (
              <div className="mt-6 flex items-center gap-4 rounded-2xl bg-gray-50 p-4 app-dark:bg-surface">

                <div className="flex h-11 w-16 items-center justify-center rounded-lg bg-white text-sm font-bold shadow-sm app-dark:bg-surface app-dark:text-gray-100">
                  —
                </div>

                <div>

                  <p className="font-semibold app-dark:text-gray-100">
                    No payment method
                  </p>

                  <p className="mt-1 text-xs text-muted app-dark:text-slate-500">
                    Add a card when starting your Flowex trial.
                  </p>

                </div>

              </div>
            )}

          </div>

          {billingError && (
            <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-600 app-dark:border-red-500/30 app-dark:bg-red-500/10 app-dark:text-red-400">
              {billingError}
            </p>
          )}

          {/* PLAN COMPARISON */}
          <section id="plans" className="mt-10 scroll-mt-8" aria-labelledby="plans-heading">
            <div>
              <p className="text-sm font-semibold text-brand-primary app-dark:text-brand-primary">
                FLOWEX PLANS
              </p>
              <h2 id="plans-heading" className="mt-2 text-2xl font-black sm:text-3xl app-dark:text-gray-100">
                Choose the plan that fits
              </h2>
              <p className="mt-2 text-sm text-gray-500 app-dark:text-muted">
                More ways to grow your workflows are on the way.
              </p>
            </div>

            <div className="mt-6 grid gap-5 md:grid-cols-3">
              <article className={`flex flex-col rounded-[28px] border-2 p-6 shadow-sm ${hasPremiumAccess ? "border-brand-primary bg-white app-dark:bg-surface" : "border-border-subtle bg-white app-dark:bg-surface"}`}>
                <p className="text-xs font-bold tracking-wide text-brand-primary app-dark:text-brand-primary">
                  {plan === "trial" ? "TRIAL PLAN" : plan === "pro" ? "CURRENT PLAN" : "AVAILABLE PLAN"}
                </p>
                <h3 className="mt-3 text-xl font-bold app-dark:text-gray-100">Flowex Pro</h3>
                <div className="mt-4 space-y-2">
                  <p className="text-lg font-bold app-dark:text-gray-100">$15 <span className="text-sm font-medium text-muted">/ month</span></p>
                  <p className="text-lg font-bold app-dark:text-gray-100">$120 <span className="text-sm font-medium text-muted">/ year</span></p>
                </div>
                {hasPremiumAccess && billingInterval && (
                  <p className="mt-3 text-sm font-semibold text-brand-primary app-dark:text-brand-primary">
                    Current billing: {billingInterval === "annual" ? "Annual" : "Monthly"}
                  </p>
                )}
                <p className="mt-4 flex-1 text-sm text-gray-500 app-dark:text-muted">
                  {plan === "trial" ? "Your 3-day Pro trial is active." : "Automate your lead capture with Flowex Pro."}
                </p>
                {plan === "free" ? (
                  <Link href="/checkout" className="flowex-primary-button mt-6 block rounded-xl px-4 py-3 text-center text-sm font-semibold text-white transition hover:-translate-y-0.5">
                    Start 3-Day Free Trial
                  </Link>
                ) : (
                  <span className="mt-6 block rounded-xl border border-border-subtle bg-gray-50 px-4 py-3 text-center text-sm font-semibold text-gray-500 app-dark:bg-surface">
                    {plan === "trial" ? "3-Day Trial Active" : "Current Plan"}
                  </span>
                )}
              </article>

              <article className="flex flex-col rounded-[28px] border border-border-subtle bg-gray-50/80 p-6 app-dark:bg-surface/70">
                <span className="w-fit rounded-full bg-gray-200 px-3 py-1 text-xs font-bold text-gray-600 app-dark:bg-surface-subtle app-dark:text-muted">
                  COMING SOON
                </span>
                <h3 className="mt-4 text-xl font-bold text-gray-700 app-dark:text-gray-100">Flowex Plus</h3>
                <p className="mt-4 flex-1 text-sm text-gray-500 app-dark:text-muted">More workflows and team features.</p>
                <span className="mt-6 block rounded-xl border border-border-subtle px-4 py-3 text-center text-sm font-semibold text-muted">
                  Coming Soon
                </span>
              </article>

              <article className="flex flex-col rounded-[28px] border border-border-subtle bg-gray-50/80 p-6 app-dark:bg-surface/70">
                <span className="w-fit rounded-full bg-gray-200 px-3 py-1 text-xs font-bold text-gray-600 app-dark:bg-surface-subtle app-dark:text-muted">
                  COMING SOON
                </span>
                <h3 className="mt-4 text-xl font-bold text-gray-700 app-dark:text-gray-100">Flowex Advanced</h3>
                <p className="mt-2 text-sm font-semibold text-gray-600 app-dark:text-muted">Custom Pricing</p>
                <p className="mt-4 flex-1 text-sm text-gray-500 app-dark:text-muted">Advanced automation for larger teams.</p>
                <span className="mt-6 block rounded-xl border border-border-subtle px-4 py-3 text-center text-sm font-semibold text-muted">
                  Coming Soon
                </span>
              </article>
            </div>
          </section>

        </div>

      </section>

      </main>
    </RouteGuard>
  );
}

export default function BillingPage() {
  return (
    <Suspense fallback={null}>
      <BillingPageContent />
    </Suspense>
  );
}
