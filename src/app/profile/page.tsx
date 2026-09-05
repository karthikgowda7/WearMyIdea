"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { UserButton, useClerk, useUser } from "@clerk/nextjs";

// ── Types ─────────────────────────────────────────────────────────────────────
interface ProfileData {
    name: string;
    phone: string;
    addressLine1: string;
    city: string;
    state: string;
    pincode: string;
}

type Toast = { type: "success" | "error"; message: string } | null;

// ── Reusable field ────────────────────────────────────────────────────────────
function Field({
    label, value, onChange, placeholder, type = "text", readOnly = false,
}: {
    label: string;
    value: string;
    onChange?: (v: string) => void;
    placeholder?: string;
    type?: string;
    readOnly?: boolean;
}) {
    return (
        <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-500">{label}</label>
            <input
                type={type}
                value={value}
                readOnly={readOnly}
                placeholder={placeholder}
                onChange={onChange ? (e) => onChange(e.target.value) : undefined}
                className={`w-full rounded-lg border px-4 py-2.5 text-sm outline-none transition
                    placeholder:text-gray-400 focus:border-gray-400 focus:ring-1 focus:ring-gray-100
                    ${readOnly
                        ? "cursor-not-allowed border-gray-100 bg-gray-50 text-gray-400"
                        : "border-gray-200 bg-white text-gray-900 hover:border-gray-300"
                    }`}
            />
        </div>
    );
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function ProfilePage() {
    const { signOut } = useClerk();
    const { user: clerkUser } = useUser();

    // Email comes from Clerk directly — always fresh, never stale
    const clerkEmail = clerkUser?.primaryEmailAddress?.emailAddress ?? "";

    const [form, setForm] = useState<ProfileData>({
        name: "", phone: "", addressLine1: "", city: "", state: "", pincode: "",
    });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [toast, setToast] = useState<Toast>(null);

    const showToast = useCallback((type: "success" | "error", message: string) => {
        setToast({ type, message });
        setTimeout(() => setToast(null), 4000);
    }, []);

    const fetchProfile = useCallback(async () => {
        try {
            const res = await fetch("/api/profile");
            const data = await res.json();
            if (!res.ok) throw new Error(data?.error ?? "Load failed");
            setForm({
                name:         data.name         ?? "",
                phone:        data.phone        ?? "",
                addressLine1: data.addressLine1 ?? "",
                city:         data.city         ?? "",
                state:        data.state        ?? "",
                pincode:      data.pincode      ?? "",
            });
        } catch (err) {
            showToast("error", err instanceof Error ? err.message : "Could not load profile.");
        } finally {
            setLoading(false);
        }
    }, [showToast]);

    useEffect(() => {
        fetchProfile();
    }, [fetchProfile]);

    function field(key: keyof ProfileData) {
        return (value: string) => setForm((prev) => ({ ...prev, [key]: value }));
    }

    async function handleSave(e: React.FormEvent) {
        e.preventDefault();

        // Client-side validation
        if (form.phone && !/^\d{10}$/.test(form.phone.trim())) {
            return showToast("error", "Phone must be exactly 10 digits.");
        }
        if (form.pincode && !/^\d{6}$/.test(form.pincode.trim())) {
            return showToast("error", "Pincode must be exactly 6 digits.");
        }

        try {
            setSaving(true);
            const res = await fetch("/api/profile", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(form),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data?.error ?? "Save failed");
            showToast("success", "Profile saved!");
        } catch (err) {
            showToast("error", err instanceof Error ? err.message : "Failed to save.");
        } finally {
            setSaving(false);
        }
    }

    return (
        <main className="min-h-screen bg-gray-50">
            {/* ── Nav ── */}
            <nav className="sticky top-0 z-40 border-b border-gray-100 bg-white/80 backdrop-blur-md">
                <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-3">
                    <Link href="/studio" className="text-lg font-bold tracking-tight">WearMyIdea</Link>
                    <div className="flex items-center gap-6">
                        <Link href="/studio" className="text-sm font-medium text-gray-500 transition hover:text-gray-900">Studio</Link>
                        <Link href="/orders" className="text-sm font-medium text-gray-500 transition hover:text-gray-900">My Orders</Link>
                        <Link href="/profile" className="text-sm font-medium text-gray-900">Profile</Link>
                        <UserButton />
                    </div>
                </div>
            </nav>

            {/* ── Toast ── */}
            {toast && (
                <div className={`fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-full px-6 py-2.5 text-sm font-medium shadow-lg
                    ${toast.type === "success" ? "bg-gray-900 text-white" : "bg-red-500 text-white"}`}
                >
                    {toast.message}
                </div>
            )}

            {/* ── Body ── */}
            <div className="mx-auto max-w-3xl px-6 py-12">
                <h1 className="text-2xl font-bold tracking-tight text-gray-900">My Profile</h1>
                <p className="mt-1 text-sm text-gray-500">Manage your personal info and default shipping address.</p>

                {loading ? (
                    <div className="mt-16 flex justify-center">
                        <div className="h-6 w-6 animate-spin rounded-full border-2 border-gray-200 border-t-black" />
                    </div>
                ) : (
                    <form onSubmit={handleSave} className="mt-8 space-y-6">
                        {/* Personal Info */}
                        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                            <p className="mb-5 text-xs font-semibold uppercase tracking-widest text-gray-400">Personal Info</p>
                            <div className="space-y-4">
                                {/* Read-only email — always shows live Clerk email */}
                                <Field
                                    label="Email Address"
                                    value=""
                                    readOnly
                                    placeholder={clerkEmail || "your@email.com"}
                                />
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Field label="Full Name" value={form.name} onChange={field("name")} placeholder="John Doe" />
                                    <Field label="Phone" value={form.phone} onChange={field("phone")} placeholder="9876543210" type="tel" />
                                </div>
                            </div>
                        </section>

                        {/* Shipping Address */}
                        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                            <p className="mb-5 text-xs font-semibold uppercase tracking-widest text-gray-400">Shipping Address</p>
                            <div className="space-y-4">
                                <Field label="Address" value={form.addressLine1} onChange={field("addressLine1")} placeholder="123 Main Street, Area" />
                                <div className="grid gap-4 sm:grid-cols-3">
                                    <Field label="City"    value={form.city}    onChange={field("city")}    placeholder="Bangalore" />
                                    <Field label="State"   value={form.state}   onChange={field("state")}   placeholder="Karnataka" />
                                    <Field label="Pincode" value={form.pincode} onChange={field("pincode")} placeholder="560001" />
                                </div>
                            </div>
                        </section>

                        {/* Actions */}
                        <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
                            <button
                                type="submit"
                                disabled={saving}
                                className="rounded-lg bg-black px-8 py-2.5 text-sm font-semibold text-white transition hover:bg-gray-800 disabled:opacity-50"
                            >
                                {saving ? "Saving…" : "Save Changes"}
                            </button>
                            <button
                                type="button"
                                onClick={() => signOut({ redirectUrl: "/" })}
                                className="rounded-lg border border-gray-200 px-8 py-2.5 text-sm font-semibold text-gray-600 transition hover:bg-gray-50"
                            >
                                Sign Out
                            </button>
                        </div>
                    </form>
                )}
            </div>
        </main>
    );
}
