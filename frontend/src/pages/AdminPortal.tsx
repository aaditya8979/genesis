import { ChangeEvent, FormEvent, useMemo, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Cloud,
  Download,
  Flame,
  HardDrive,
  KeyRound,
  Lock,
  Moon,
  PauseCircle,
  PlayCircle,
  Radio,
  RefreshCw,
  Search,
  Send,
  Server,
  Sun,
  Unlock,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { apiFetch, getActiveWsUrl } from "../lib/gateway";
import { toggleColorScheme, useResolvedTheme } from "../lib/theme";

interface Props {
  onBackTerminal: () => void;
}

type CohortTab = "REAL" | "DUMMY" | "ALL";
type IssuedCodeRow = { registration_no: string; email: string; full_name: string; login_code: string };

const ISSUED_CODES_STORAGE_KEY = "genesis_admin_issued_codes";

function loadStoredIssuedCodes(): IssuedCodeRow[] {
  try {
    const raw = sessionStorage.getItem(ISSUED_CODES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function csvSafeCell(v: string | number | boolean): string {
  const s = String(v ?? "");
  // Prevent CSV formula injection (=, +, -, @) in Excel / Google Sheets
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function AdminPortal({ onBackTerminal }: Props) {
  const theme = useResolvedTheme();
  const [secretInput, setSecretInput] = useState("");
  const [authorized, setAuthorized] = useState(Boolean(localStorage.getItem("genesis_admin_token")));
  const [wsStatus, setWsStatus] = useState<"LIVE" | "RECONNECTING" | "SUPERSEDED">("RECONNECTING");
  const [overview, setOverview] = useState<any>(null);

  // Instant Top-Up & Lookup State
  const [lookupReg, setLookupReg] = useState("");
  const [topupAmount, setTopupAmount] = useState(5000);
  const [lookedUpUser, setLookedUpUser] = useState<any>(null);
  const [latestIssuedCode, setLatestIssuedCode] = useState<{ registration_no: string; code: string } | null>(null);

  // Cohort & Real Participant Import State
  const [cohortTab, setCohortTab] = useState<CohortTab>("REAL");
  const [showImportDrawer, setShowImportDrawer] = useState(false);
  const [singleReg, setSingleReg] = useState("");
  const [singleEmail, setSingleEmail] = useState("");
  const [singleName, setSingleName] = useState("");
  const [bulkCsvText, setBulkCsvText] = useState("");
  const [importCash, setImportCash] = useState(25000);
  const [importBusy, setImportBusy] = useState(false);
  const [issuedBatchCodes, setIssuedBatchCodes] = useState<IssuedCodeRow[]>(() => loadStoredIssuedCodes());

  const mergeIssuedCodes = (incoming: IssuedCodeRow[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    setIssuedBatchCodes((prev) => {
      const map = new Map<string, IssuedCodeRow>();
      for (const row of prev) map.set(row.registration_no, row);
      for (const row of incoming) map.set(row.registration_no, row);
      const next = Array.from(map.values());
      try {
        sessionStorage.setItem(ISSUED_CODES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage limits
      }
      return next;
    });
  };

  const clearIssuedCodes = () => {
    setIssuedBatchCodes([]);
    try {
      sessionStorage.removeItem(ISSUED_CODES_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  // Market Controls State
  const [whaleSymbol, setWhaleSymbol] = useState("TMND");
  const [whaleSide, setWhaleSide] = useState<"BUY" | "SELL">("SELL");
  const [whaleQty, setWhaleQty] = useState(10000);
  const [overrideSymbol, setOverrideSymbol] = useState("TMND");
  const [overridePrice, setOverridePrice] = useState(180);
  const [broadcastText, setBroadcastText] = useState("");
  const [rosterSearch, setRosterSearch] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);
  const [wsReconnectNonce, setWsReconnectNonce] = useState(0);
  const restoreFileRef = useRef<HTMLInputElement | null>(null);

  // Semi-Admin Volunteer Management State
  const [saEmail, setSaEmail] = useState("");
  const [saRegNo, setSaRegNo] = useState("");
  const [saName, setSaName] = useState("");
  const [saBusy, setSaBusy] = useState(false);
  const [latestSemiAdmin, setLatestSemiAdmin] = useState<{
    email: string;
    registration_no: string;
    semi_admin_code: string;
  } | null>(null);

  const fetchOverview = async () => {
    try {
      const data = await apiFetch<any>("/api/v1/admin/overview");
      setOverview(data);
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403 || err?.message?.includes("403") || err?.message?.includes("Admin")) {
        localStorage.removeItem("genesis_admin_token");
        setAuthorized(false);
      }
    }
  };

  useEffect(() => {
    if (!authorized) return;
    let disposed = false;
    let ws: WebSocket | null = null;
    let pingTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let retryCount = 0;

    fetchOverview();

    const connectAdminWs = () => {
      if (disposed) return;
      const token = localStorage.getItem("genesis_admin_token") || "";
      if (!token) {
        setAuthorized(false);
        return;
      }

      setWsStatus("RECONNECTING");
      ws = new WebSocket(getActiveWsUrl("/ws/admin"));

      ws.onopen = () => {
        if (disposed || !ws) {
          ws?.close();
          return;
        }
        // Send Admin JWT in frame payload rather than URL query params (Bug 9)
        ws.send(JSON.stringify({ type: "auth", token }));
        retryCount = 0;
        setWsStatus("LIVE");
        fetchOverview();

        if (pingTimer) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) ws.send('{"type":"ping"}');
        }, 15000);
      };

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.event === "ADMIN_TELEMETRY") setOverview(msg.data);
          else if (msg.event === "CHECKIN_QUEUE_UPDATE") fetchOverview();
        } catch {
          // ignore
        }
      };

      ws.onclose = (evt) => {
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (disposed) return;

        if (evt.code === 4001) {
          // P6: Superseded by another active Admin Desk tab
          setWsStatus("SUPERSEDED");
          toast.warning("Live telemetry paused: another Admin Desk tab is active.");
          return;
        }
        if (evt.code === 1008) {
          localStorage.removeItem("genesis_admin_token");
          setAuthorized(false);
          return;
        }

        // Bug 15: Auto-reconnect after backend restarts or network drops
        setWsStatus("RECONNECTING");
        retryCount += 1;
        const delay = Math.min(1000 * Math.pow(2, Math.min(retryCount, 4)), 10000) + Math.random() * 1000;
        reconnectTimer = window.setTimeout(connectAdminWs, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connectAdminWs();

    return () => {
      disposed = true;
      if (pingTimer) window.clearInterval(pingTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [authorized, wsReconnectNonce]);

  const handleAdminAuth = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<any>("/api/v1/auth/admin-login", {
        method: "POST",
        body: JSON.stringify({ secret_key: secretInput.trim() }),
      });
      localStorage.setItem("genesis_admin_token", res.access_token);
      setSecretInput("");
      setAuthorized(true);
      toast.success("Admin Command Desk unlocked");
    } catch (err: any) {
      toast.error(err?.message || "Invalid Admin Secret Key");
    }
  };

  const handleTopup = async (regNo: string, amount: number) => {
    if (!regNo.trim()) return;
    try {
      const res = await apiFetch<any>("/api/v1/admin/topup", {
        method: "POST",
        body: JSON.stringify({ registration_no: regNo.trim(), amount }),
      });
      toast.success(
        `Credited +₹${amount} to ${res.registration_no} (Delivered live to ${res.ws_delivered_tabs} tab(s))`
      );
      fetchOverview();
      if (lookedUpUser?.user?.registration_no === res.registration_no) {
        handleLookup(res.registration_no);
      }
    } catch (err: any) {
      toast.error(err?.message || "Top-up failed");
    }
  };

  const handleLookup = async (regNo: string) => {
    if (!regNo.trim()) return;
    try {
      const res = await apiFetch<any>(`/api/v1/admin/user/${encodeURIComponent(regNo.trim())}`);
      setLookedUpUser(res);
    } catch (err: any) {
      toast.error(err?.message || "Student not found");
    }
  };

  const handleFreezeToggle = async (regNo: string, freeze: boolean) => {
    try {
      await apiFetch("/api/v1/admin/user/freeze", {
        method: "POST",
        body: JSON.stringify({ registration_no: regNo, is_frozen: freeze }),
      });
      toast.success(`${regNo} ${freeze ? "FROZEN" : "RESTORED"} live`);
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Action failed");
    }
  };

  const handleCohortSwitch = async (regNo: string, nextCohort: "REAL" | "DUMMY") => {
    try {
      await apiFetch("/api/v1/admin/user/cohort", {
        method: "PATCH",
        body: JSON.stringify({ registration_no: regNo, cohort: nextCohort }),
      });
      toast.success(`Moved ${regNo} -> ${nextCohort} cohort`);
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Cohort switch failed");
    }
  };

  const handleIssueCode = async (regNo: string) => {
    if (!regNo.trim()) return;
    try {
      const res = await apiFetch<any>(`/api/v1/admin/user/${encodeURIComponent(regNo.trim().toUpperCase())}/issue-code`, {
        method: "POST",
      });
      setLatestIssuedCode({ registration_no: res.registration_no, code: res.login_code });
      mergeIssuedCodes([
        {
          registration_no: res.registration_no,
          email: res.email || "",
          full_name: res.full_name || res.registration_no,
          login_code: res.login_code,
        },
      ]);
      toast.success(`1-Time Code for ${res.registration_no}: ${res.login_code}`, { duration: 10000 });
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Failed to issue one-time code");
    }
  };

  const handleSingleRealAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!singleReg.trim() || !singleEmail.trim() || importBusy) return;
    setImportBusy(true);
    try {
      const res = await apiFetch<any>("/api/v1/admin/users/import-real", {
        method: "POST",
        timeoutMs: 30000,
        body: JSON.stringify({
          participants: [
            {
              registration_no: singleReg.trim().toUpperCase(),
              email: singleEmail.trim().toLowerCase(),
              full_name: singleName.trim() || singleReg.trim().toUpperCase(),
            },
          ],
          starting_cash: importCash,
        }),
      });
      if (Array.isArray(res.issued_codes) && res.issued_codes.length > 0) {
        mergeIssuedCodes(res.issued_codes);
        const c = res.issued_codes[0];
        setLatestIssuedCode({ registration_no: c.registration_no, code: c.login_code });
        toast.success(`Saved ${c.registration_no} — 1-Time Code: ${c.login_code}`, { duration: 10000 });
      } else {
        toast.success(`Saved REAL participant (${res.created} added, ${res.updated} updated — existing active code kept)`);
      }
      setSingleReg("");
      setSingleEmail("");
      setSingleName("");
      setCohortTab("REAL");
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save real student");
    } finally {
      setImportBusy(false);
    }
  };

  const handleBulkCsvImport = async () => {
    if (importBusy) return;
    const lines = bulkCsvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const items: Array<{ registration_no: string; email: string; full_name: string }> = [];

    for (const line of lines) {
      const parts = line.split(/[,\t;]+/).map((p) => p.trim());
      if (parts.length < 2) continue;
      // Support either "REG,EMAIL,NAME" or "EMAIL,REG,NAME"
      const isFirstEmail = parts[0].includes("@");
      const email = isFirstEmail ? parts[0] : parts[1];
      const regNo = isFirstEmail ? parts[1] : parts[0];
      const fullName = parts[2] || regNo;
      if (!email.includes("@") || regNo.length < 3) continue;
      items.push({ registration_no: regNo.toUpperCase(), email: email.toLowerCase(), full_name: fullName });
    }

    if (items.length === 0) {
      toast.error("Provide lines formatted as: REG_NO, email@vitbhopal.ac.in, Full Name");
      return;
    }

    setImportBusy(true);
    let totalCreated = 0;
    let totalUpdated = 0;
    let totalCodes = 0;
    const CHUNK_SIZE = 50;
    let remainingStart = 0;
    try {
      for (let i = 0; i < items.length; i += CHUNK_SIZE) {
        remainingStart = i;
        const batch = items.slice(i, i + CHUNK_SIZE);
        const res = await apiFetch<any>("/api/v1/admin/users/import-real", {
          method: "POST",
          timeoutMs: 30000,
          body: JSON.stringify({ participants: batch, starting_cash: importCash }),
        });
        totalCreated += Number(res.created || 0);
        totalUpdated += Number(res.updated || 0);
        if (Array.isArray(res.issued_codes) && res.issued_codes.length > 0) {
          mergeIssuedCodes(res.issued_codes);
          totalCodes += res.issued_codes.length;
        }
      }
      toast.success(
        `Real cohort imported: ${totalCreated} created, ${totalUpdated} updated (${totalCodes} codes issued)`
      );
      setBulkCsvText("");
      setCohortTab("REAL");
      fetchOverview();
    } catch (err: any) {
      if (totalCreated > 0 || totalUpdated > 0) {
        const remainingLines = lines.slice(remainingStart).join("\n");
        setBulkCsvText(remainingLines);
      }
      toast.error(err?.message || "Bulk import failed");
    } finally {
      setImportBusy(false);
    }
  };

  const downloadIssuedCodesCsv = () => {
    if (issuedBatchCodes.length === 0) return;
    const header = ["RegNo", "Email", "FullName", "OneTimeCode"];
    const lines = [
      header.join(","),
      ...issuedBatchCodes.map((r) => [r.registration_no, r.email, r.full_name, r.login_code].map(csvSafeCell).join(",")),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "genesis-2026-checkin-codes.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const exportTallyCsv = async () => {
    try {
      const tally = await apiFetch<any>("/api/v1/admin/tally");
      const rows = cohortTab === "DUMMY" ? tally.dummy_tally : tally.real_tally;
      const header = [
        "Rank",
        "Cohort",
        "RegNo",
        "FullName",
        "Email",
        "CashBalance",
        "HoldingsValue",
        "CollateralLocked",
        "ShortLiability",
        "UnrealizedPnL",
        "TotalCredited",
        "NetWorth",
        "NetReturnPct",
        "PositionsCount",
        "Frozen",
      ];
      const lines = [
        header.join(","),
        ...rows.map((r: any, idx: number) =>
          [
            idx + 1,
            r.cohort,
            r.registration_no,
            r.full_name || r.registration_no,
            r.email,
            r.cash_balance.toFixed(2),
            (r.holdings_value ?? 0).toFixed(2),
            r.collateral_locked.toFixed(2),
            (r.short_liability ?? 0).toFixed(2),
            (r.unrealized_pnl ?? 0).toFixed(2),
            r.total_credited.toFixed(2),
            r.net_worth.toFixed(2),
            (r.net_return_pct ?? 0).toFixed(2),
            r.positions_count,
            r.is_frozen ? "YES" : "NO",
          ]
            .map(csvSafeCell)
            .join(",")
        ),
      ];
      const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `genesis-2026-${cohortTab === "DUMMY" ? "dummy" : "real"}-tally.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${rows.length} ${cohortTab === "DUMMY" ? "Dummy" : "Real"} user rows`);
    } catch (err: any) {
      toast.error(err?.message || "Tally export failed");
    }
  };

  const triggerManualBackup = async () => {
    setBackupBusy(true);
    try {
      const res = await apiFetch<any>("/api/v1/system/backup/now", { method: "POST" });
      toast.success(
        `Snapshot seq #${res.backup.seq} saved locally${res.backup.supabase_synced ? " + Supabase" : ""}${
          res.backup.standby_synced ? " + Standby" : ""
        }`
      );
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Manual backup failed");
    } finally {
      setBackupBusy(false);
    }
  };

  const downloadSnapshotJson = async () => {
    setBackupBusy(true);
    try {
      const snap = await apiFetch<any>("/api/v1/system/snapshot");
      const blob = new Blob([JSON.stringify(snap)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `genesis_backup_seq_${snap.seq || 0}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded portable snapshot (${(blob.size / 1024).toFixed(0)} KB)`);
    } catch (err: any) {
      toast.error(err?.message || "Snapshot download failed");
    } finally {
      setBackupBusy(false);
    }
  };

  const restoreFromSupabase = async () => {
    if (
      !window.confirm(
        "Pull and restore the latest snapshot from Supabase Vault? A pre-restore backup of current live data will be saved first."
      )
    ) {
      return;
    }
    setBackupBusy(true);
    try {
      let res: any;
      try {
        res = await apiFetch<any>("/api/v1/system/backup/restore-supabase?confirm=true", { method: "POST" });
      } catch (err: any) {
        if (err?.status === 409) {
          const override = window.confirm(
            `${err.message}\n\nProceeding will overwrite covered accounts back to this older Supabase snapshot. Force restore anyway?`
          );
          if (!override) return;
          res = await apiFetch<any>("/api/v1/system/backup/restore-supabase?confirm=true&force=true", {
            method: "POST",
          });
        } else {
          throw err;
        }
      }
      toast.success(`Restored ${res.restored_users} users (seq #${res.seq}) from Supabase Vault!`);
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Supabase restore failed");
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBackupBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        parsed.schema_version !== 2 ||
        !Array.isArray(parsed.users) ||
        !Array.isArray(parsed.wallets) ||
        !Array.isArray(parsed.holdings) ||
        parsed.users.length === 0
      ) {
        toast.error("Invalid snapshot file: expected GENESIS schema v2 JSON with users, wallets & holdings.");
        return;
      }

      const confirmed = window.confirm(
        `Restore snapshot "${file.name}"?\n\n` +
          `• Sequence: #${parsed.seq ?? 0}\n` +
          `• Exported: ${parsed.exported_at ?? "unknown"}\n` +
          `• Users: ${parsed.users.length}, Holdings: ${parsed.holdings.length}, Transactions: ${parsed.transactions?.length ?? 0}\n\n` +
          `A pre-restore backup of current live state will be saved automatically first.`
      );
      if (!confirmed) return;

      let res: any;
      try {
        res = await apiFetch<any>("/api/v1/system/restore?confirm=true", {
          method: "POST",
          body: JSON.stringify(parsed),
        });
      } catch (err: any) {
        if (err?.status === 409) {
          const forceConfirm = window.confirm(
            `${err.message}\n\nRestoring an older snapshot may revert covered student cash/holdings. Force restore anyway?`
          );
          if (!forceConfirm) return;
          res = await apiFetch<any>("/api/v1/system/restore?confirm=true&force=true", {
            method: "POST",
            body: JSON.stringify(parsed),
          });
        } else {
          throw err;
        }
      }
      toast.success(`Restored ${res.restored_users} users & ${res.restored_holdings} holdings (seq #${res.seq})`);
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Invalid or failed snapshot file restore");
    } finally {
      setBackupBusy(false);
    }
  };

  const triggerEra = async (era: any) => {
    const triggeredList: string[] = overview?.triggered_era_ids || [];
    if (triggeredList.includes(era.id)) {
      toast.warning(`${era.name} was already triggered in this round. Reset Base first to run it again.`);
      return;
    }
    if (
      !window.confirm(
        `Trigger macro era shock "${era.name}" (${era.severity})?\n\nThis immediately reprices all floor stocks and can only run once per round.`
      )
    ) {
      return;
    }
    try {
      const res = await apiFetch<any>("/api/v1/admin/scenario/trigger", {
        method: "POST",
        body: JSON.stringify({ era_id: era.id }),
      });
      toast.success(`Triggered: ${res.era} (Liquidations: ${res.liquidations_triggered})`);
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Era trigger failed");
    }
  };

  const fireWhale = async () => {
    try {
      const res = await apiFetch<any>("/api/v1/admin/whale", {
        method: "POST",
        body: JSON.stringify({ symbol: whaleSymbol, side: whaleSide, quantity: whaleQty }),
      });
      toast.success(`Whale ${whaleSide} ${whaleQty} ${whaleSymbol}: ₹${res.before} -> ₹${res.after}`);
    } catch (err: any) {
      toast.error(err?.message || "Whale injection failed");
    }
  };

  const fireOverride = async () => {
    try {
      const res = await apiFetch<any>("/api/v1/admin/price-override", {
        method: "POST",
        body: JSON.stringify({ symbol: overrideSymbol, target_price: overridePrice }),
      });
      toast.success(`Forced ${res.symbol} -> ₹${res.price}`);
    } catch (err: any) {
      toast.error(err?.message || "Price override failed");
    }
  };

  const toggleMarket = async () => {
    const next = !(overview?.is_market_open ?? true);
    await apiFetch("/api/v1/admin/market/pause", {
      method: "PATCH",
      body: JSON.stringify({ is_market_open: next }),
    });
    fetchOverview();
  };

  const toggleTicks = async () => {
    const next = !(overview?.ticks_enabled ?? true);
    await apiFetch("/api/v1/admin/ticks/toggle", {
      method: "PATCH",
      body: JSON.stringify({ ticks_enabled: next }),
    });
    fetchOverview();
  };

  const setRegime = async (regime: "CALM" | "DYNAMIC" | "FRENZY") => {
    await apiFetch("/api/v1/admin/volatility", {
      method: "PATCH",
      body: JSON.stringify({ regime, simulate_flow: true }),
    });
    toast.success(`Volatility Regime set to ${regime}`);
    fetchOverview();
  };

  const sendBroadcast = async (e: FormEvent) => {
    e.preventDefault();
    if (!broadcastText.trim()) return;
    await apiFetch("/api/v1/admin/broadcast", {
      method: "POST",
      body: JSON.stringify({ headline: broadcastText.trim() }),
    });
    toast.success("Headline pushed to Floor Wire");
    setBroadcastText("");
    fetchOverview();
  };

  const resetMarketToBase = async (resetReal = false) => {
    if (resetReal) {
      const ok = window.confirm(
        "Full Event Reset?\n\n" +
          "This will reset all 30 stocks to Round 0 Base prices, wipe all DUMMY & REAL participant holdings/orders, and reset every wallet back to ₹25,000.00."
      );
      if (!ok) return;
    }
    try {
      const res = await apiFetch<any>(
        `/api/v1/admin/market/reset-prices${resetReal ? "?reset_real=true" : ""}`,
        { method: "POST" }
      );
      toast.success(
        resetReal
          ? `Full Reset complete: ${res.stocks_reset} stocks, ${res.dummies_reset} bots & ${res.real_reset} students restored to ₹25,000`
          : `Reset ${res.stocks_reset} stocks & ${res.dummies_reset ?? 0} dummy bots to Round 0 Base`
      );
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Market reset failed");
    }
  };

  const handleAssignSemiAdmin = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = saEmail.trim().toLowerCase();
    const cleanReg = saRegNo.trim().toUpperCase();
    if (!cleanEmail.endsWith("@vitbhopal.ac.in")) {
      toast.error("Volunteer email must end with @vitbhopal.ac.in");
      return;
    }
    setSaBusy(true);
    try {
      const res = await apiFetch<any>("/api/v1/admin/semi-admin/assign", {
        method: "POST",
        body: JSON.stringify({
          email: cleanEmail,
          registration_no: cleanReg,
          full_name: saName.trim() || undefined,
        }),
      });
      setLatestSemiAdmin(res);
      toast.success(`Assigned Semi-Admin to ${res.email} (Code: ${res.semi_admin_code})`);
      setSaEmail("");
      setSaRegNo("");
      setSaName("");
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Failed to assign Semi-Admin");
    } finally {
      setSaBusy(false);
    }
  };

  const handleToggleSemiAdmin = async (regNo: string, active: boolean, regenerateCode = false) => {
    try {
      const res = await apiFetch<any>(`/api/v1/admin/semi-admin/${encodeURIComponent(regNo)}/toggle`, {
        method: "POST",
        body: JSON.stringify({ active, regenerate_code: regenerateCode }),
      });
      if (res.semi_admin_code && regenerateCode) {
        setLatestSemiAdmin({ email: res.email, registration_no: regNo, semi_admin_code: res.semi_admin_code });
      }
      toast.success(
        active
          ? `Resumed Semi-Admin Desk for ${regNo}`
          : `Paused Semi-Admin for ${regNo} — switched cleanly to Normal Participant`
      );
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Failed to update Semi-Admin state");
    }
  };

  const handleDeleteUser = async (regNo: string, email: string) => {
    const ok = window.confirm(
      `Remove participant ${regNo} (${email})?\n\nThis deletes their account, wallet, and test trades so they can re-register cleanly.`
    );
    if (!ok) return;
    try {
      await apiFetch<any>(`/api/v1/admin/user/${encodeURIComponent(regNo)}`, { method: "DELETE" });
      toast.success(`Removed ${regNo} cleanly`);
      if (lookedUpUser?.user?.registration_no === regNo) {
        setLookedUpUser(null);
      }
      fetchOverview();
    } catch (err: any) {
      toast.error(err?.message || "Failed to remove participant");
    }
  };

  const allParticipants = overview?.participants || [];
  const realParticipants = useMemo(
    () => allParticipants.filter((p: any) => (p.cohort || "REAL") === "REAL"),
    [allParticipants]
  );
  const dummyParticipants = useMemo(
    () => allParticipants.filter((p: any) => p.cohort === "DUMMY"),
    [allParticipants]
  );

  const visibleRoster = useMemo(() => {
    const base =
      cohortTab === "REAL"
        ? realParticipants
        : cohortTab === "DUMMY"
        ? dummyParticipants
        : allParticipants;
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (p: any) =>
        p.registration_no.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        (p.full_name || "").toLowerCase().includes(q)
    );
  }, [cohortTab, realParticipants, dummyParticipants, allParticipants, rosterSearch]);

  if (!authorized) {
    return (
      <div className="min-h-[100dvh] bg-[var(--tv-bg)] text-[var(--tv-text)] flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-2xl p-6 space-y-4 shadow-2xl">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-base font-bold text-[var(--tv-text)]">Admin Command Desk</h1>
              <p className="text-xs text-[var(--tv-muted)] mt-0.5">
                Enter organizer master key to manage cohorts &amp; live regimes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => toggleColorScheme()}
              aria-label="Toggle color theme"
              className="p-1.5 rounded-lg border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
          <form onSubmit={handleAdminAuth} className="space-y-3">
            <input
              type="password"
              required
              placeholder="Admin Secret Key"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--tv-bg)] border border-[var(--tv-border)] text-sm font-mono text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold text-sm transition-colors"
            >
              Unlock Command Desk
            </button>
          </form>
          <button
            type="button"
            onClick={onBackTerminal}
            className="text-xs text-[var(--tv-muted)] hover:text-[var(--tv-text)] flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Supercharts Terminal
          </button>
        </div>
      </div>
    );
  }

  const cs = overview?.cohort_summary;

  return (
    <div className="min-h-[100dvh] bg-[var(--tv-bg)] text-[var(--tv-text)] flex flex-col">
      {/* TradingView-style 44px Admin Toolbar */}
      <header className="h-11 bg-[var(--tv-bg)] border-b border-[var(--tv-border)] px-3 flex items-center justify-between gap-2 shrink-0 overflow-x-auto scroller">
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onBackTerminal}
            className="px-2.5 py-1 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-xs font-medium flex items-center gap-1 text-[var(--tv-text)] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Floor
          </button>
          <span className="font-bold text-xs tracking-wider text-[var(--tv-text)]">
            GENESIS 2026 · ADMIN COMMAND
          </span>
          {wsStatus === "LIVE" ? (
            <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-[#089981]/15 border border-[#089981]/30 text-[#089981]">
              LIVE WS
            </span>
          ) : wsStatus === "SUPERSEDED" ? (
            <button
              type="button"
              onClick={() => setWsReconnectNonce((n) => n + 1)}
              className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-[#D99A38]/15 border border-[#D99A38]/40 text-[#D99A38] hover:bg-[#D99A38]/25"
              title="Another Admin tab took over live telemetry. Click to take over in this tab."
            >
              PAUSED · Take Over
            </button>
          ) : (
            <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-[#DC4C5A]/15 border border-[#DC4C5A]/30 text-[#DC4C5A]">
              RECONNECTING...
            </span>
          )}
          <span className="hidden md:inline text-[11px] font-mono px-2 py-0.5 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] text-[var(--tv-muted)]">
            {overview?.active_scenario_name || "Loading..."}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded p-0.5 text-[10px] font-mono">
            {(["CALM", "DYNAMIC", "FRENZY"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRegime(r)}
                className={`px-2 py-0.5 rounded font-semibold transition-colors ${
                  overview?.volatility_regime === r
                    ? "bg-[#2962FF] text-white"
                    : "text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={toggleMarket}
            className={`px-2.5 py-1 rounded text-xs font-semibold border flex items-center gap-1 transition-colors ${
              overview?.is_market_open
                ? "bg-[#F23645]/10 text-[#F23645] border-[#F23645]/30 hover:bg-[#F23645]/20"
                : "bg-[#089981]/10 text-[#089981] border-[#089981]/30 hover:bg-[#089981]/20"
            }`}
          >
            {overview?.is_market_open ? (
              <>
                <PauseCircle className="w-3.5 h-3.5" /> PAUSE
              </>
            ) : (
              <>
                <PlayCircle className="w-3.5 h-3.5" /> RESUME
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => resetMarketToBase(false)}
            title="Reset all 30 stock prices, candles, eras, and wipe all DUMMY bot positions back to ₹25,000"
            className="px-2.5 py-1 rounded text-xs font-semibold border border-[var(--tv-border)] bg-[var(--tv-surface)] hover:bg-[var(--tv-hover)] text-[var(--tv-text)] transition-colors"
          >
            Reset Base
          </button>

          <button
            type="button"
            onClick={() => resetMarketToBase(true)}
            title="Full Event Reset: reset market + wipe DUMMY & REAL participant holdings back to ₹25,000"
            className="px-2.5 py-1 rounded text-xs font-semibold border border-[#F23645]/40 bg-[#F23645]/10 hover:bg-[#F23645]/20 text-[#F23645] transition-colors"
          >
            Full Reset
          </button>

          <button
            type="button"
            onClick={toggleTicks}
            className="px-2.5 py-1 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] text-xs font-mono font-medium text-[var(--tv-text)] hover:bg-[var(--tv-hover)] transition-colors"
          >
            Ticks: {overview?.ticks_enabled ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            onClick={() => toggleColorScheme()}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            className="p-1.5 rounded hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[var(--tv-text)] transition-colors"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              localStorage.removeItem("genesis_admin_token");
              clearIssuedCodes();
              setAuthorized(false);
            }}
            title="Lock Admin Desk"
            aria-label="Lock Admin Desk"
            className="p-1.5 rounded hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[#F23645] transition-colors"
          >
            <Lock className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="p-3 space-y-3 flex-1 min-w-0">
        {/* Hairline Telemetry & Cohort Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 border border-[var(--tv-border)] bg-[var(--tv-surface)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--tv-border)] rounded-lg overflow-hidden">
          <div className="p-3">
            <div className="text-[11px] text-[var(--tv-muted)] flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5 text-[#089981]" /> Concurrent Sockets
            </div>
            <div className="text-xl font-mono font-bold text-[var(--tv-text)] mt-1 tabular-nums">
              {overview?.active_sockets ?? 0}
            </div>
            <div className="text-[10px] text-[var(--tv-muted)] font-mono">
              Evicted slow: {overview?.evicted_slow_clients ?? 0} · {overview?.orders_per_sec ?? 0} ord/s
            </div>
          </div>

          <div className="p-3">
            <div className="text-[11px] text-[#089981] font-semibold flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" /> Real Event Cohort
            </div>
            <div className="text-xl font-mono font-bold text-[var(--tv-text)] mt-1 tabular-nums">
              {cs?.real_count ?? realParticipants.length}
            </div>
            <div className="text-[10px] text-[var(--tv-muted)] font-mono tabular-nums">
              Pool: ₹{(cs?.real_net_worth_pool ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}
            </div>
          </div>

          <div className="p-3">
            <div className="text-[11px] text-[var(--tv-muted)] flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[#2962FF]" /> Dummy Sim Cohort
            </div>
            <div className="text-xl font-mono font-bold text-[var(--tv-text)] mt-1 tabular-nums">
              {cs?.dummy_count ?? dummyParticipants.length}
            </div>
            <div className="text-[10px] text-[var(--tv-muted)] font-mono tabular-nums">
              Sim Pool: ₹{(cs?.dummy_net_worth_pool ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}
            </div>
          </div>

          <div className="p-3">
            <div className="text-[11px] text-[var(--tv-muted)] flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-[#089981]" /> Total Cash &amp; Escrow
            </div>
            <div className="text-xl font-mono font-bold text-[var(--tv-text)] mt-1 tabular-nums">
              ₹{(overview?.total_cash_circulation ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}
            </div>
            <div className="text-[10px] text-[var(--tv-muted)] font-mono">
              Authoritative DB ({overview?.registered_count ?? 0} total)
            </div>
          </div>

          <div className="p-3 col-span-2 lg:col-span-1">
            <div className="text-[11px] text-[var(--tv-muted)] flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-[#F23645]" /> Floor Wire Broadcast
            </div>
            <form onSubmit={sendBroadcast} className="flex gap-1.5 mt-1.5">
              <input
                type="text"
                placeholder="Push alert banner..."
                value={broadcastText}
                onChange={(e) => setBroadcastText(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
              />
              <button
                type="submit"
                aria-label="Send headline broadcast"
                className="px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>

        {/* Main Controls Row: Top-Up Desk + Era Triggers + Whale/Override */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-lg p-3.5 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#089981]">
              Live Wallet Top-Up &amp; Lookup
            </h2>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Reg No (e.g. 25BCE10421)"
                value={lookupReg}
                onChange={(e) => setLookupReg(e.target.value.toUpperCase())}
                className="flex-1 px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono text-xs uppercase text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
              />
              <button
                type="button"
                onClick={() => handleLookup(lookupReg)}
                className="px-3 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-xs font-medium text-[var(--tv-text)] flex items-center gap-1 transition-colors"
              >
                <Search className="w-3.5 h-3.5" /> Inspect
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="number"
                value={topupAmount}
                onChange={(e) => setTopupAmount(Number(e.target.value) || 0)}
                className="w-24 px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono text-xs text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
              />
              {[5000, 10000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleTopup(lookupReg, preset)}
                  className="px-2 py-1.5 rounded bg-[#089981]/10 hover:bg-[#089981]/20 border border-[#089981]/30 text-[#089981] font-mono text-xs font-semibold"
                >
                  +₹{preset / 1000}k
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleTopup(lookupReg, topupAmount)}
                className="flex-1 py-1.5 rounded bg-[#089981] hover:bg-[#067A67] text-white text-xs font-semibold transition-colors"
              >
                Credit Live
              </button>
            </div>

            {lookedUpUser && (
              <div className="p-2.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs space-y-1">
                <div className="flex justify-between font-mono items-center">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-[var(--tv-text)]">{lookedUpUser.user.registration_no}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                        lookedUpUser.user.cohort === "DUMMY"
                          ? "bg-[var(--tv-hover)] text-[var(--tv-muted)]"
                          : "bg-[#2962FF]/15 text-[#2962FF]"
                      }`}
                    >
                      {lookedUpUser.user.cohort || "REAL"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleFreezeToggle(lookedUpUser.user.registration_no, !lookedUpUser.user.is_frozen)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 ${
                      lookedUpUser.user.is_frozen
                        ? "bg-[#089981]/15 text-[#089981]"
                        : "bg-[#F23645]/15 text-[#F23645]"
                    }`}
                  >
                    {lookedUpUser.user.is_frozen ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                    {lookedUpUser.user.is_frozen ? "UNFREEZE" : "FREEZE"}
                  </button>
                </div>
                <div className="text-[var(--tv-muted)] truncate">{lookedUpUser.user.email}</div>
                <div className="flex justify-between pt-1 font-mono tabular-nums">
                  <span>Cash: ₹{lookedUpUser.portfolio.cash_balance.toLocaleString("en-IN")}</span>
                  <span className="text-[#089981]">
                    Net: ₹{lookedUpUser.portfolio.net_worth.toLocaleString("en-IN")}
                  </span>
                </div>
                {(lookedUpUser.user.cohort === "REAL" ||
                  !String(lookedUpUser.user.email || "").endsWith("@dummy.genesis2026.in")) && (
                  <div className="pt-1.5 flex items-center justify-between gap-2 border-t border-[var(--tv-border)]/60">
                    <button
                      type="button"
                      onClick={() => handleIssueCode(lookedUpUser.user.registration_no)}
                      className="px-2 py-1 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/35 text-[#2962FF] font-mono text-[10px] font-semibold"
                    >
                      Issue 1-Time Code
                    </button>
                    {latestIssuedCode && latestIssuedCode.registration_no === lookedUpUser.user.registration_no ? (
                      <span className="font-mono text-[11px] font-bold text-[#089981] tracking-widest">
                        CODE: {latestIssuedCode.code}
                      </span>
                    ) : (
                      <span className="font-mono text-[10px] text-[var(--tv-muted)]">
                        {lookedUpUser.user.has_active_code ? "Active code issued" : "No unused code"}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-lg p-3.5 space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#2962FF] flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" /> Macro Era Shock Triggers
            </h2>
            <div className="grid grid-cols-2 gap-1.5 max-h-[210px] overflow-y-auto scroller pr-1">
              {(overview?.eras || []).map((era: any) => {
                const isActive = overview?.active_era_id === era.id;
                const alreadyTriggered = (overview?.triggered_era_ids || []).includes(era.id);
                return (
                  <button
                    key={era.id}
                    type="button"
                    disabled={alreadyTriggered}
                    onClick={() => triggerEra(era)}
                    className={`p-2 rounded text-left border text-[11px] transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      isActive
                        ? "bg-[#2962FF]/15 border-[#2962FF] text-[var(--tv-text)]"
                        : alreadyTriggered
                        ? "bg-[var(--tv-bg)] border-[var(--tv-border)] text-[var(--tv-muted)]"
                        : era.severity === "CRASH"
                        ? "bg-[#F23645]/10 hover:bg-[#F23645]/20 border-[#F23645]/30 text-[var(--tv-text)]"
                        : "bg-[#089981]/10 hover:bg-[#089981]/20 border-[#089981]/30 text-[var(--tv-text)]"
                    }`}
                  >
                    <div className="font-semibold truncate">{era.name}</div>
                    <div className="text-[9px] font-mono opacity-75">
                      {alreadyTriggered ? `${era.severity} · APPLIED` : era.severity}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-lg p-3.5 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#F23645]">
              Whale Injection &amp; Price Override
            </h2>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={whaleSymbol}
                onChange={(e) => setWhaleSymbol(e.target.value.toUpperCase())}
                className="w-16 px-2 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono text-xs uppercase text-[var(--tv-text)]"
              />
              <select
                value={whaleSide}
                onChange={(e) => setWhaleSide(e.target.value as "BUY" | "SELL")}
                className="px-2 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono text-xs text-[var(--tv-text)]"
              >
                <option value="SELL">DUMP (SELL)</option>
                <option value="BUY">PUMP (BUY)</option>
              </select>
              <input
                type="number"
                value={whaleQty}
                onChange={(e) => setWhaleQty(Number(e.target.value) || 1000)}
                className="w-20 px-2 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono text-xs text-[var(--tv-text)]"
              />
              <button
                type="button"
                onClick={fireWhale}
                className="flex-1 py-1.5 rounded bg-[#F23645] hover:bg-[#D62839] text-white text-xs font-semibold transition-colors"
              >
                Inject
              </button>
            </div>

            <div className="pt-2.5 border-t border-[var(--tv-border)] flex gap-1.5 items-center">
              <span className="text-[11px] text-[var(--tv-muted)]">Force ₹:</span>
              <input
                type="text"
                value={overrideSymbol}
                onChange={(e) => setOverrideSymbol(e.target.value.toUpperCase())}
                className="w-16 px-2 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono text-xs uppercase text-[var(--tv-text)]"
              />
              <input
                type="number"
                min={10}
                value={overridePrice}
                onChange={(e) => setOverridePrice(Number(e.target.value) || 10)}
                className="w-20 px-2 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono text-xs text-[var(--tv-text)]"
              />
              <button
                type="button"
                onClick={fireOverride}
                className="flex-1 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-[var(--tv-text)] text-xs font-semibold transition-colors"
              >
                Set Price
              </button>
            </div>
          </section>
        </div>

        {/* Multi-Tier Backup & Disaster Recovery Vault */}
        <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-lg p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#2962FF]">
                3-Tier Backup &amp; Failover Vault (5s Cadence)
              </h2>
              <p className="text-[11px] text-[var(--tv-muted)]">
                Auto-mirrors ledger, transactions &amp; candles to Local Disk, Warm Standby, and Supabase without blocking orders.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={backupBusy}
                onClick={triggerManualBackup}
                className="px-2.5 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${backupBusy ? "animate-spin" : ""}`} />
                Backup Now
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={downloadSnapshotJson}
                className="px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-xs font-medium text-[var(--tv-text)] flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Download .json
              </button>
              <input
                ref={restoreFileRef}
                type="file"
                accept="application/json,.json"
                onChange={handleRestoreFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => restoreFileRef.current?.click()}
                className="px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-xs font-medium text-[var(--tv-text)] flex items-center gap-1.5 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Restore .json
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={restoreFromSupabase}
                className="px-2.5 py-1.5 rounded bg-[#089981]/15 hover:bg-[#089981]/25 border border-[#089981]/30 text-[#089981] text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Cloud className="w-3.5 h-3.5" />
                Pull from Supabase
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs font-mono">
            <div className="p-2.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] flex items-start gap-2">
              <HardDrive className="w-4 h-4 text-[#089981] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold text-[var(--tv-text)]">Tier 1 · Local Disk Vault</div>
                <div className="text-[11px] text-[var(--tv-muted)]">
                  seq #{overview?.backup_status?.local_latest_seq ?? 0} ·{" "}
                  {overview?.backup_status?.local_history_count ?? 0} checkpoints
                </div>
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] flex items-start gap-2">
              <Server className="w-4 h-4 text-[#2962FF] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold text-[var(--tv-text)]">
                  Tier 2 · Standby: {overview?.backup_status?.standby_last_status ?? "DISABLED"}
                </div>
                <div className="text-[11px] text-[var(--tv-muted)] truncate">
                  {overview?.backup_status?.standby_push_url ||
                    overview?.backup_status?.primary_pull_url ||
                    "Set STANDBY_SYNC_URL or PRIMARY_SYNC_URL"}
                </div>
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] flex items-start gap-2">
              <Cloud className="w-4 h-4 text-[#089981] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold text-[var(--tv-text)]">
                  Tier 3 · Supabase: {overview?.backup_status?.supabase_last_status ?? "DISABLED"}
                </div>
                <div className="text-[11px] text-[var(--tv-muted)] truncate">
                  {overview?.backup_status?.supabase_mode === "DISABLED"
                    ? "Set SUPABASE_DB_URL or SUPABASE_URL"
                    : `${overview?.backup_status?.supabase_mode} · seq #${overview?.backup_status?.supabase_last_seq ?? 0}`}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Volunteer Semi-Admin Control & Live Student Verification Queue */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-lg p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#2962FF] flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5" /> Event Volunteers (Semi-Admin Control)
              </h2>
              <span className="text-[10px] font-mono text-[var(--tv-muted)]">
                {(overview?.semi_admins || []).filter((s: any) => s.is_semi_admin).length} Active
              </span>
            </div>

            <form onSubmit={handleAssignSemiAdmin} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                type="email"
                required
                placeholder="volunteer@vitbhopal.ac.in"
                value={saEmail}
                onChange={(e) => setSaEmail(e.target.value)}
                className="sm:col-span-2 px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
              />
              <input
                type="text"
                required
                minLength={3}
                placeholder="Reg No (e.g. 24BCE1001)"
                value={saRegNo}
                onChange={(e) => setSaRegNo(e.target.value.toUpperCase())}
                className="px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] font-mono uppercase text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
              />
              <input
                type="text"
                placeholder="Volunteer Name (Optional)"
                value={saName}
                onChange={(e) => setSaName(e.target.value)}
                className="sm:col-span-2 px-2.5 py-1.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-[var(--tv-text)] focus:outline-none focus:border-[#2962FF]"
              />
              <button
                type="submit"
                disabled={saBusy}
                className="px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-60 text-white font-semibold transition-colors"
              >
                {saBusy ? "Assigning..." : "Assign Semi-Admin"}
              </button>
            </form>

            {latestSemiAdmin && (
              <div className="p-2.5 rounded bg-[#2962FF]/10 border border-[#2962FF]/35 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div className="text-[11px] font-semibold text-[#2962FF]">Special Volunteer Code Generated</div>
                  <div className="text-[11px] text-[var(--tv-text)]">
                    {latestSemiAdmin.email} ({latestSemiAdmin.registration_no})
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded bg-[var(--tv-bg)] border border-[#2962FF]/40 font-mono text-sm font-bold tracking-widest text-[#2962FF] select-all">
                  {latestSemiAdmin.semi_admin_code}
                </span>
              </div>
            )}

            <div className="space-y-1.5 max-h-44 overflow-y-auto scroller pr-1">
              {(overview?.semi_admins || []).length === 0 ? (
                <div className="text-xs text-[var(--tv-muted)] py-3 text-center">
                  No volunteers assigned yet. Assign any @vitbhopal.ac.in volunteer above.
                </div>
              ) : (
                (overview?.semi_admins || []).map((sa: any) => (
                  <div
                    key={sa.user_id}
                    className="p-2 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--tv-text)] flex items-center gap-1.5">
                        <span className="font-mono">{sa.registration_no}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold ${
                            sa.is_semi_admin
                              ? "bg-[#089981]/15 text-[#089981]"
                              : "bg-[#F59E0B]/15 text-[#F59E0B]"
                          }`}
                        >
                          {sa.is_semi_admin ? "ACTIVE DESK" : "PAUSED · NORMAL"}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--tv-muted)] truncate">
                        {sa.email}
                        {sa.semi_admin_code ? ` · Code: ${sa.semi_admin_code}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleSemiAdmin(sa.registration_no, !sa.is_semi_admin, false)}
                        className={`px-2 py-1 rounded text-[11px] font-semibold ${
                          sa.is_semi_admin
                            ? "bg-[#F23645]/15 hover:bg-[#F23645]/25 text-[#F23645]"
                            : "bg-[#089981]/15 hover:bg-[#089981]/25 text-[#089981]"
                        }`}
                      >
                        {sa.is_semi_admin ? "Stop -> Normal" : "Resume Desk"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleSemiAdmin(sa.registration_no, true, true)}
                        title="Generate fresh volunteer special code"
                        className="px-2 py-1 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 text-[#2962FF] font-mono text-[10px] font-semibold"
                      >
                        New Code
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-lg p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#F59E0B] flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" /> Live Check-In Requests &amp; All Issued Codes
              </h2>
              <span className="px-2 py-0.5 rounded bg-[#F59E0B]/15 text-[#F59E0B] font-mono text-[10px] font-bold">
                {(overview?.pending_requests || []).filter((r: any) => !r.has_active_code).length} Waiting
              </span>
            </div>

            <div className="space-y-1.5 max-h-60 overflow-y-auto scroller pr-1">
              {(overview?.pending_requests || []).length === 0 ? (
                <div className="text-xs text-[var(--tv-muted)] py-6 text-center">
                  No students waiting for verification or holding unredeemed check-in codes.
                </div>
              ) : (
                (overview?.pending_requests || []).map((req: any) => (
                  <div
                    key={req.user_id}
                    className="p-2 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-[var(--tv-text)] flex items-center gap-1.5">
                        <span>{req.registration_no}</span>
                        {req.active_code ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#089981]/15 text-[#089981] font-mono text-[11px] tracking-widest select-all">
                            CODE: {req.active_code}
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-[#F59E0B]/15 text-[#F59E0B] text-[10px]">
                            WAITING
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--tv-muted)] truncate">
                        {req.email}
                        {req.issued_by ? ` · By ${req.issued_by}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleIssueCode(req.registration_no)}
                      className="px-2.5 py-1 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/35 text-[#2962FF] font-semibold text-[11px]"
                    >
                      {req.has_active_code ? "Re-Issue" : "Issue Code"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        {/* Separated Real Cohort Roster vs Dummy Simulation Bots + Tally Controls */}
        <section className="bg-[var(--tv-surface)] border border-[var(--tv-border)] rounded-lg overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[var(--tv-border)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="tablist"
                aria-label="Participant cohorts"
                className="flex items-center bg-[var(--tv-bg)] border border-[var(--tv-border)] rounded p-0.5 text-[11px] font-semibold"
              >
                <button
                  type="button"
                  onClick={() => setCohortTab("REAL")}
                  className={`px-2.5 py-1 rounded transition-colors ${
                    cohortTab === "REAL"
                      ? "bg-[#2962FF] text-white"
                      : "text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
                  }`}
                >
                  Real Participants ({realParticipants.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCohortTab("DUMMY")}
                  className={`px-2.5 py-1 rounded transition-colors ${
                    cohortTab === "DUMMY"
                      ? "bg-[#2962FF] text-white"
                      : "text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
                  }`}
                >
                  Dummy Bots ({dummyParticipants.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCohortTab("ALL")}
                  className={`px-2.5 py-1 rounded transition-colors ${
                    cohortTab === "ALL"
                      ? "bg-[#2962FF] text-white"
                      : "text-[var(--tv-muted)] hover:text-[var(--tv-text)]"
                  }`}
                >
                  All ({allParticipants.length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowImportDrawer((v) => !v)}
                className="px-2.5 py-1 rounded bg-[#089981]/10 hover:bg-[#089981]/20 border border-[#089981]/30 text-[#089981] text-[11px] font-semibold flex items-center gap-1"
              >
                <UserPlus className="w-3.5 h-3.5" /> Add Real Student / CSV
              </button>

              <button
                type="button"
                onClick={exportTallyCsv}
                className="px-2.5 py-1 rounded bg-[var(--tv-bg)] hover:bg-[var(--tv-hover)] border border-[var(--tv-border)] text-[var(--tv-text)] text-[11px] font-semibold flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Export {cohortTab === "DUMMY" ? "Dummy" : "Real"} Tally CSV
              </button>
            </div>

            <input
              type="text"
              placeholder="Search reg_no, name, or email..."
              value={rosterSearch}
              onChange={(e) => setRosterSearch(e.target.value)}
              className="px-2.5 py-1 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] text-xs text-[var(--tv-text)] w-64 focus:outline-none focus:border-[#2962FF]"
            />
          </div>

          {/* Collapsible Real Participant Registration & Bulk CSV Importer */}
          {showImportDrawer && (
            <div className="p-3.5 border-b border-[var(--tv-border)] bg-[var(--tv-bg)] grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
              <form onSubmit={handleSingleRealAdd} className="space-y-2">
                <div className="font-semibold text-[#089981] uppercase tracking-wider text-[11px]">
                  Save Single Real Participant (Isolated REAL Cohort)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Reg No (e.g. 25BCE10421)"
                    value={singleReg}
                    onChange={(e) => setSingleReg(e.target.value.toUpperCase())}
                    className="px-2.5 py-1.5 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] font-mono uppercase text-[var(--tv-text)]"
                  />
                  <input
                    type="email"
                    required
                    placeholder="student@vitbhopal.ac.in"
                    value={singleEmail}
                    onChange={(e) => setSingleEmail(e.target.value)}
                    className="px-2.5 py-1.5 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] text-[var(--tv-text)]"
                  />
                  <input
                    type="text"
                    placeholder="Full Name"
                    value={singleName}
                    onChange={(e) => setSingleName(e.target.value)}
                    className="px-2.5 py-1.5 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] text-[var(--tv-text)]"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-[11px] text-[var(--tv-muted)] font-mono">
                    Starting ₹:
                  </label>
                  <input
                    type="number"
                    min={100}
                    value={importCash}
                    onChange={(e) => setImportCash(Number(e.target.value) || 25000)}
                    className="w-24 px-2 py-1 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] font-mono text-[var(--tv-text)]"
                  />
                  <button
                    type="submit"
                    disabled={importBusy}
                    className="px-3 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-50 text-white font-semibold"
                  >
                    {importBusy ? "Saving..." : "Save Real User"}
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                <div className="font-semibold text-[#2962FF] uppercase tracking-wider text-[11px]">
                  Bulk Import Real Participants (CSV: REG_NO, EMAIL, FULL_NAME)
                </div>
                <textarea
                  rows={2}
                  placeholder={"25BCE10001, student1@vitbhopal.ac.in, Aarav Patel\n25BAI10002, student2@vitbhopal.ac.in, Diya Nair"}
                  value={bulkCsvText}
                  onChange={(e) => setBulkCsvText(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-[var(--tv-surface)] border border-[var(--tv-border)] font-mono text-[11px] text-[var(--tv-text)]"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={importBusy}
                    onClick={handleBulkCsvImport}
                    className="px-3 py-1 rounded bg-[#089981] hover:bg-[#067A67] disabled:opacity-50 text-white font-semibold"
                  >
                    {importBusy ? "Importing..." : "Import Bulk Real Roster"}
                  </button>
                  {issuedBatchCodes.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={downloadIssuedCodesCsv}
                        className="px-3 py-1 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/35 text-[#2962FF] font-semibold flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" /> Download 1-Time Codes CSV ({issuedBatchCodes.length})
                      </button>
                      <button
                        type="button"
                        onClick={clearIssuedCodes}
                        className="px-2.5 py-1 rounded bg-[var(--tv-surface)] hover:bg-[var(--tv-hover)] border border-[var(--tv-border)] text-[var(--tv-muted)] text-[11px] font-medium"
                      >
                        Clear List
                      </button>
                    </>
                  )}
                </div>
              </div>
              {issuedBatchCodes.length > 0 && (
                <div className="lg:col-span-2 p-2.5 rounded bg-[var(--tv-surface)] border border-[#089981]/30 space-y-1">
                  <div className="text-[11px] font-semibold text-[#089981]">
                    Latest Issued Single-Use Login Codes (distribute at check-in; stored hashed only):
                  </div>
                  <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto scroller font-mono text-[11px]">
                    {issuedBatchCodes.map((c) => (
                      <span
                        key={c.registration_no}
                        className="px-2 py-0.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)]"
                      >
                        {c.registration_no}: <strong className="text-[#089981]">{c.login_code}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div tabIndex={0} role="region" aria-label="Participant roster" className="overflow-auto scroller max-h-[360px]">
            <table className="w-full text-left border-separate border-spacing-0 text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--tv-surface)] text-[10px] uppercase text-[var(--tv-muted)]">
                <tr>
                  <th className="py-2 px-3.5 border-b border-[var(--tv-border)]">Rank</th>
                  <th className="py-2 px-2.5 border-b border-[var(--tv-border)]">Cohort</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)]">Reg No</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)]">Participant &amp; Email</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right">Cash</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right">Net Worth</th>
                  <th className="py-2 px-3 border-b border-[var(--tv-border)] text-right">Return</th>
                  <th className="py-2 px-3.5 border-b border-[var(--tv-border)] text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--tv-border)]/50">
                {visibleRoster.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-xs text-[var(--tv-muted)]">
                      No participants in this cohort view yet. Click &ldquo;Add Real Student / CSV&rdquo; or have students sign in.
                    </td>
                  </tr>
                ) : (
                  visibleRoster.map((p: any, idx: number) => {
                    const cohort = p.cohort || "REAL";
                    const retPct = p.net_return_pct ?? 0;
                    return (
                      <tr key={p.user_id} className="hover:bg-[var(--tv-hover)]/60">
                        <td className="py-2 px-3.5 font-mono text-[var(--tv-muted)]">#{idx + 1}</td>
                        <td className="py-2 px-2.5">
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold ${
                              cohort === "REAL"
                                ? "bg-[#089981]/15 text-[#089981]"
                                : "bg-[var(--tv-bg)] border border-[var(--tv-border)] text-[var(--tv-muted)]"
                            }`}
                          >
                            {cohort}
                          </span>
                        </td>
                        <th className="py-2 px-3 font-mono font-bold text-[var(--tv-text)]">
                          {p.registration_no}
                        </th>
                        <td className="py-2 px-3">
                          <div className="font-medium text-[var(--tv-text)] flex items-center gap-1.5">
                            <span>{p.full_name || p.registration_no}</span>
                            {p.is_semi_admin && (
                              <span className="px-1.5 py-0.5 rounded bg-[#2962FF]/15 text-[#2962FF] font-mono text-[9px] font-bold">
                                VOLUNTEER
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--tv-muted)]">{p.email}</div>
                          {p.active_code && (
                            <div className="text-[10px] font-mono text-[#089981] mt-0.5">
                              Code: <strong>{p.active_code}</strong> ({p.issued_by || "Admin"})
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--tv-text)]">
                          ₹{p.cash_balance.toLocaleString("en-IN")}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold tabular-nums text-[#089981]">
                          ₹{p.net_worth.toLocaleString("en-IN")}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono font-semibold tabular-nums ${
                            retPct >= 0 ? "text-[#089981]" : "text-[#F23645]"
                          }`}
                        >
                          {retPct >= 0 ? "+" : ""}
                          {retPct.toFixed(2)}%
                        </td>
                        <td className="py-2 px-3.5 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleTopup(p.registration_no, 5000)}
                            className="px-2 py-0.5 rounded bg-[#089981]/15 hover:bg-[#089981]/25 text-[#089981] font-mono text-[11px] font-semibold"
                          >
                            +₹5k
                          </button>
                          {(cohort === "REAL" ||
                            !String(p.email || "").endsWith("@dummy.genesis2026.in")) && (
                            <button
                              type="button"
                              onClick={() => handleIssueCode(p.registration_no)}
                              title="Issue new one-time login code"
                              className="px-2 py-0.5 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 text-[#2962FF] font-mono text-[10px] font-semibold"
                            >
                              Code
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handleCohortSwitch(p.registration_no, cohort === "REAL" ? "DUMMY" : "REAL")
                            }
                            title={cohort === "REAL" ? "Move to Dummy cohort" : "Promote to Real cohort"}
                            className="px-2 py-0.5 rounded bg-[var(--tv-bg)] border border-[var(--tv-border)] hover:bg-[var(--tv-hover)] text-[var(--tv-muted)] hover:text-[var(--tv-text)] font-mono text-[10px]"
                          >
                            {cohort === "REAL" ? "→ Dummy" : "→ Real"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFreezeToggle(p.registration_no, !p.is_frozen)}
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              p.is_frozen
                                ? "bg-[#089981]/15 text-[#089981]"
                                : "bg-[#F23645]/15 text-[#F23645]"
                            }`}
                          >
                            {p.is_frozen ? "Unfreeze" : "Freeze"}
                          </button>
                          {cohort === "REAL" && (
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(p.registration_no, p.email)}
                              title="Remove test participant cleanly so they can re-register"
                              className="px-2 py-0.5 rounded bg-[var(--tv-bg)] border border-[#F23645]/35 hover:bg-[#F23645]/15 text-[#F23645] font-mono text-[10px] font-semibold"
                            >
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
