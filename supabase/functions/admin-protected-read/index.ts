const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "POST, OPTIONS",
	"Access-Control-Allow-Headers": "authorization, apikey, content-type, x-yumi-session-token",
	"Access-Control-Max-Age": "86400",
};

const SUPABASE_URL = (Deno.env.get("YUMI_SUPABASE_URL") ?? Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const SERVICE_ROLE_KEY = Deno.env.get("YUMI_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ADMIN_ROLES = new Set(["admin", "administrator", "owner", "superadmin", "super admin"]);
const ACTIONS = {
	orders: { table: "pos_orders", permission: "orders:view" },
	booking: { table: "pos_booking_orders", permission: "orders:view" },
	finance: { table: "pos_financial_transactions", permission: "finance:view" },
} as const;

// Dashboard command center: hanya fungsi admin_* berikut yang boleh dipanggil.
// Nama klien -> fungsi SQL + izin Yumi yang wajib dimiliki (atau peran admin).
const RPC_ACTIONS = {
	sales_summary: { fn: "admin_sales_summary", permission: "orders:view" },
	sales_trend: { fn: "admin_sales_trend", permission: "orders:view" },
	sales_heatmap: { fn: "admin_sales_heatmap", permission: "orders:view" },
	sales_breakdown: { fn: "admin_sales_breakdown", permission: "orders:view" },
	cashflow_summary: { fn: "admin_cashflow_summary", permission: "finance:view" },
	djiwapay_overview: { fn: "admin_djiwapay_overview", permission: "finance:view" },
	attendance_today: { fn: "admin_attendance_today", permission: "users:manage" },
	activity_feed: { fn: "admin_activity_feed", permission: "orders:view" },
	ecosystem_summary: { fn: "admin_ecosystem_summary", permission: "orders:view" },
	web_traffic: { fn: "admin_web_traffic", permission: "analytics:view" },
	actions_summary: { fn: "admin_actions_summary", permission: "orders:view" },
	shift_opname_admin_list: { fn: "shift_opname_admin_list", permission: "inventory:manage" },
	shift_checks_for_shift: { fn: "shift_checks_for_shift", permission: "finance:view" },
	loyalty_customer_stamps: { fn: "admin_loyalty_customer_stamps", permission: "customers:manage" },
} as const;

type Json = Record<string, unknown>;
type Query = {
	select?: string;
	eq?: Record<string, unknown>;
	gte?: Record<string, unknown>;
	gt?: Record<string, unknown>;
	lte?: Record<string, unknown>;
	lt?: Record<string, unknown>;
	in?: Record<string, unknown[]>;
	order?: Array<{ column: string; ascending?: boolean; nullsFirst?: boolean }>;
	range?: [number, number];
	limit?: number;
};

function response(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}
function fail(code: string, message: string, status: number) {
	return response({ success: false, error: { code, message } }, status);
}
function safeColumn(value: unknown): string {
	const column = String(value ?? "");
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(column)) throw new Error("Invalid query column");
	return column;
}
function encodeFilter(params: URLSearchParams, operator: string, column: string, value: unknown) {
	// PostgREST expects duplicate query keys for combined bounds, e.g.
	// `createdAt=gte.<start>&createdAt=lte.<end>`. `set()` silently replaced
	// the lower bound with the upper bound and made time-windowed dashboard
	// reads return old rows instead of the requested period.
	if (value === null) params.append(column, "is.null");
	else params.append(column, `${operator}.${String(value)}`);
}
async function restRead(table: string, query: Query) {
	if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new Error("Protected read is not configured");
	const params = new URLSearchParams();
	const select = query.select ? String(query.select) : "*";
	if (!/^[A-Za-z0-9_.*(), ]+$/.test(select)) throw new Error("Invalid select");
	params.set("select", select);
	for (const [column, value] of Object.entries(query.eq ?? {})) encodeFilter(params, "eq", safeColumn(column), value);
	for (const [column, value] of Object.entries(query.gte ?? {})) encodeFilter(params, "gte", safeColumn(column), value);
	for (const [column, value] of Object.entries(query.gt ?? {})) encodeFilter(params, "gt", safeColumn(column), value);
	for (const [column, value] of Object.entries(query.lte ?? {})) encodeFilter(params, "lte", safeColumn(column), value);
	for (const [column, value] of Object.entries(query.lt ?? {})) encodeFilter(params, "lt", safeColumn(column), value);
	for (const [column, values] of Object.entries(query.in ?? {})) {
		if (!Array.isArray(values) || values.length > 200) throw new Error("Invalid in filter");
		params.set(safeColumn(column), `in.(${values.map((item) => String(item).replace(/[(),]/g, "")).join(",")})`);
	}
	const orderParts: string[] = [];
	for (const item of query.order ?? []) {
		const direction = item.ascending === false ? "desc" : "asc";
		const nulls = item.nullsFirst === true ? ".nullsfirst" : item.nullsFirst === false ? ".nullslast" : "";
		orderParts.push(safeColumn(item.column) + "." + direction + nulls);
	}
	if (orderParts.length) params.set("order", orderParts.join(","));
	if (query.range) {
		const [from, to] = query.range;
		if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to - from > 1000) throw new Error("Invalid range");
		params.set("offset", String(from));
		params.set("limit", String(to - from + 1));
	} else if (query.limit !== undefined) {
		const limit = Number(query.limit);
		if (!Number.isInteger(limit) || limit < 0 || limit > 2000) throw new Error("Invalid limit");
		params.set("limit", String(limit));
	}
	let result: Response | undefined;
	let lastError: unknown;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		try {
			result = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${params}`, {
				headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, Accept: "application/json" },
				signal: AbortSignal.timeout(8_000),
			});
			if (result.ok || (result.status < 500 && result.status !== 429) || attempt === 1) break;
		} catch (error) {
			lastError = error;
			if (attempt === 1) throw error;
		}
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	if (!result) throw lastError instanceof Error ? lastError : new Error("Protected DB read failed");
	if (!result.ok) throw new Error(`Protected DB read failed (${result.status})`);
	return await result.json();
}
async function restRpc(fn: string, args: Json) {
	if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new Error("Protected read is not configured");
	let result: Response | undefined;
	let lastError: unknown;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		try {
			result = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
				method: "POST",
				headers: {
					apikey: SERVICE_ROLE_KEY,
					Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
					"Content-Type": "application/json",
					Accept: "application/json",
				},
				body: JSON.stringify(args),
				signal: AbortSignal.timeout(12_000),
			});
			if (result.ok || (result.status < 500 && result.status !== 429) || attempt === 1) break;
		} catch (error) {
			lastError = error;
			if (attempt === 1) throw error;
		}
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	if (!result) throw lastError instanceof Error ? lastError : new Error("Protected RPC failed");
	const rawText = await result.text();
	const parsed = rawText ? (() => { try { return JSON.parse(rawText); } catch { return null; } })() : null;
	if (!result.ok) {
		const message = parsed && typeof parsed === "object" && "message" in parsed && parsed.message ? String(parsed.message) : `Protected RPC failed (${result.status})`;
		throw Object.assign(new Error(message), { status: result.status >= 400 && result.status < 500 ? result.status : 500 });
	}
	return parsed;
}
function sanitizeRpcArgs(value: unknown): Json {
	if (value === undefined || value === null) return {};
	if (typeof value !== "object" || Array.isArray(value)) throw Object.assign(new Error("Invalid RPC arguments"), { status: 400 });
	if (JSON.stringify(value).length > 16_384) throw Object.assign(new Error("RPC arguments too large"), { status: 400 });
	return value as Json;
}
async function requireStaff(token: string, permission?: string) {
	if (!token) throw Object.assign(new Error("Unauthorized"), { status: 401 });
	const sessions = await restRead("yumi_sessions", { select: "user_source_id,expires_at", eq: { token }, limit: 1 });
	const session = sessions?.[0];
	if (!session || !session.expires_at || Date.now() >= new Date(session.expires_at).getTime()) throw Object.assign(new Error("Session expired or invalid"), { status: 401 });
	const users = await restRead("yumi_users", { select: "source_id,name,username,is_active,role_source_id", eq: { source_id: session.user_source_id }, limit: 1 });
	const user = users?.[0];
	if (!user?.is_active) throw Object.assign(new Error("Inactive user"), { status: 403 });
	// Sesi bergeser: dipakai aktif = diperpanjang 24 jam (hanya bila sisa < 12 jam, supaya hemat tulis).
	if (new Date(session.expires_at).getTime() - Date.now() < 12 * 3600_000) {
		void fetch(`${SUPABASE_URL}/rest/v1/yumi_sessions?token=eq.${encodeURIComponent(token)}`, {
			method: "PATCH",
			headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
			body: JSON.stringify({ expires_at: new Date(Date.now() + 24 * 3600_000).toISOString() }),
		}).catch(() => {});
	}
	const roles = await restRead("yumi_roles", { select: "name,permissions", eq: { source_id: user.role_source_id }, limit: 1 });
	const role = roles?.[0];
	const roleName = String(role?.name ?? "").trim().toLowerCase();
	const permissions = Array.isArray(role?.permissions) ? role.permissions.map(String) : [];
	if (permission && !ADMIN_ROLES.has(roleName) && !permissions.includes(permission)) throw Object.assign(new Error("Admin permission required"), { status: 403 });
	return {
		userId: String(user.source_id),
		userName: String(user.name || user.username || user.source_id).trim() || "Petugas",
		roleName,
	};
}

function itemsArg(value: unknown): Json {
	if (!Array.isArray(value) || value.length === 0) throw Object.assign(new Error("Data kosong"), { status: 400 });
	if (JSON.stringify(value).length > 160_000) throw Object.assign(new Error("Data terlalu besar"), { status: 400 });
	return value as Json;
}
const requireAdmin = (token: string, permission: string) => requireStaff(token, permission);
// Edit/arsip bahan: Owner, Admin, Manager, Supervisor. Hapus permanen: tanpa Supervisor.
const STOCK_DELETE_ROLES = new Set(["owner", "admin", "manager"]);
const STOCK_EDIT_ROLES = new Set([...STOCK_DELETE_ROLES, "supervisor", "supervisor / purchasing"]);
async function requireStockRole(token: string, roles: Set<string>) {
	const actor = await requireStaff(token);
	if (!roles.has(actor.roleName)) throw Object.assign(new Error(roles === STOCK_DELETE_ROLES ? "Hapus permanen hanya Owner, Admin, atau Manager" : "Hanya Owner, Admin, Manager, atau Supervisor"), { status: 403 });
	return actor;
}

Deno.serve(async (req) => {
	if (req.method === "OPTIONS") return response({ ok: true });
	if (req.method !== "POST") return fail("METHOD_NOT_ALLOWED", "POST required", 405);
	try {
		const token = (req.headers.get("x-yumi-session-token") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "").trim();
		if (!token) return fail("FORBIDDEN", "Unauthorized", 401);
		const body = await req.json() as Json;
		if (body.action === "rpc") {
			const rpcName = String(body.rpc ?? "");
			if (!Object.prototype.hasOwnProperty.call(RPC_ACTIONS, rpcName)) return fail("UNKNOWN_ACTION", "RPC is not allowed", 400);
			const rpcConfig = RPC_ACTIONS[rpcName as keyof typeof RPC_ACTIONS];
			await requireAdmin(token, rpcConfig.permission);
			const data = await restRpc(rpcConfig.fn, sanitizeRpcArgs(body.args));
			return response({ success: true, data });
		}
		if (body.action === "manual_stock_save") {
			const actor = await requireAdmin(token, "inventory:manage");
			const data = await restRpc("manual_stock_save", {
				p_input: sanitizeRpcArgs(body.input),
				p_actor_id: actor.userId,
				p_actor_name: actor.userName,
			});
			return response({ success: true, data });
		}
		if (body.action === "manual_stock_history") {
			await requireAdmin(token, "inventory:manage");
			const inventoryId = String(body.inventoryId ?? "").trim();
			if (!inventoryId || inventoryId.length > 128) return fail("INVALID_ARGUMENT", "Bahan belum dipilih", 400);
			const data = await restRpc("manual_stock_history", { p_inventory_id: inventoryId });
			return response({ success: true, data: Array.isArray(data) ? data : [] });
		}
		if (body.action === "manual_stock_create") {
			const actor = await requireAdmin(token, "inventory:manage");
			const name = String(body.name ?? "").trim();
			const unit = String(body.unit ?? "pcs").trim().toLowerCase();
			const data = await restRpc("manual_stock_create", {
				p_name: name,
				p_unit: unit,
				p_actor_id: actor.userId,
				p_actor_name: actor.userName,
			});
			return response({ success: true, data });
		}
		if (body.action === "inventory_edit_rights") {
			const actor = await requireStaff(token);
			return response({ success: true, data: { edit: STOCK_EDIT_ROLES.has(actor.roleName), remove: STOCK_DELETE_ROLES.has(actor.roleName) } });
		}
		if (body.action === "stock_option_save") {
			const actor = await requireStockRole(token, STOCK_EDIT_ROLES);
			const data = await restRpc("stock_option_save", {
				p_kind: String(body.kind ?? ""),
				p_old: body.from == null ? null : String(body.from).slice(0, 60),
				p_new: String(body.to ?? "").slice(0, 80),
				p_actor_name: actor.userName,
			});
			return response({ success: true, data });
		}
		if (body.action === "inventory_item_update") {
			const actor = await requireStockRole(token, STOCK_EDIT_ROLES);
			const data = await restRpc("inventory_item_update", {
				p_input: sanitizeRpcArgs(body.input),
				p_actor_id: actor.userId,
				p_actor_name: actor.userName,
			});
			return response({ success: true, data });
		}
		if (body.action === "inventory_archive" || body.action === "inventory_restore") {
			const actor = await requireStockRole(token, STOCK_EDIT_ROLES);
			const ids = (Array.isArray(body.ids) ? body.ids : []).map((id) => String(id).slice(0, 128)).filter(Boolean).slice(0, 200);
			if (!ids.length) return fail("INVALID_ARGUMENT", "Bahan belum dipilih", 400);
			const data = body.action === "inventory_archive"
				? await restRpc("inventory_archive_set", { p_ids: ids, p_reason: String(body.reason ?? "").slice(0, 120), p_actor_name: actor.userName })
				: await restRpc("inventory_archive_restore", { p_ids: ids });
			return response({ success: true, data });
		}
		if (body.action === "inventory_delete") {
			const actor = await requireStockRole(token, STOCK_DELETE_ROLES);
			const data = await restRpc("inventory_delete_permanent", { p_id: String(body.inventoryId ?? "").slice(0, 128), p_actor_name: actor.userName });
			return response({ success: true, data });
		}
		if (body.action === "stockist_update_meta") {
			const actor = await requireAdmin(token, "inventory:manage");
			const data = await restRpc("stockist_update_meta", {
				p_input: sanitizeRpcArgs(body.input),
				p_actor_name: actor.userName,
			});
			return response({ success: true, data });
		}
		if (body.action === "shift_opname_admin_set") {
			const actor = await requireAdmin(token, "inventory:manage");
			const data = await restRpc("shift_opname_admin_set", {
				p_inventory_id: String(body.inventoryId ?? "").slice(0, 128),
				p_area: body.area == null ? null : String(body.area),
				p_actor_name: actor.userName,
			});
			return response({ success: true, data });
		}
		// Gerbang kasir: staf aktif mana pun yang login boleh mengirim cek menu / opname shift miliknya.
		if (body.action === "shift_opname_submit") {
			const actor = await requireStaff(token);
			const data = await restRpc("shift_opname_submit", {
				p_items: itemsArg(body.items),
				p_shift_source_id: String(body.shiftSourceId ?? "").slice(0, 128),
				p_actor_id: actor.userId,
				p_actor_name: actor.userName,
			});
			return response({ success: true, data });
		}
		if (body.action === "shift_menu_check_record") {
			const actor = await requireStaff(token);
			const data = await restRpc("shift_menu_check_record", {
				p_items: itemsArg(body.items),
				p_shift_source_id: String(body.shiftSourceId ?? "").slice(0, 128),
				p_actor_id: actor.userId,
				p_actor_name: actor.userName,
			});
			return response({ success: true, data });
		}
		const action = body.action as keyof typeof ACTIONS;
		const config = ACTIONS[action];
		if (!config) return fail("UNKNOWN_ACTION", "Read action is not allowed", 400);
		await requireAdmin(token, config.permission);
		const data = await restRead(config.table, (body.query ?? {}) as Query);
		return response({ success: true, data: Array.isArray(data) ? data : [] });
	} catch (error) {
		const status = Number((error as { status?: number })?.status ?? 500);
		if (status >= 500) console.error("admin-protected-read failed", error);
		return fail(status === 401 || status === 403 ? "FORBIDDEN" : "READ_FAILED", status >= 500 ? "Protected read unavailable" : String((error as Error).message), status);
	}
});
