import { AlertTriangle, Archive, ArrowDownLeft, ArrowUpRight, Package, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiGetJson, apiPatchJson, apiPostJson } from "../api/client";
import type { RouteKey } from "../config/roleNavigation";
import type { InventoryProduct } from "../types/platform";
import RoleKpiStrip from "./RoleKpiStrip";

interface PharmacyInventoryProps {
  onNavigate?: (key: RouteKey) => void;
}

export default function PharmacyInventory({ onNavigate }: PharmacyInventoryProps) {
  const [products, setProducts] = useState<InventoryProduct[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [alertFilter, setAlertFilter] = useState<"all" | "low_stock" | "expiring">("all");
  const [kpiTick, setKpiTick] = useState(0);
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Add product form
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Surgical Consumables");
  const [skuBatch, setSkuBatch] = useState("");
  const [qty, setQty] = useState("25");
  const [minStock, setMinStock] = useState("15");
  const [expiryDate, setExpiryDate] = useState("2027-06-30");
  const [location, setLocation] = useState("Central Store A-01");

  const load = useCallback(async () => {
    setError("");
    try {
      const [inv, mov] = await Promise.all([
        apiGetJson<InventoryProduct[]>(
          `/inventory?q=${encodeURIComponent(query)}${catFilter ? `&category=${encodeURIComponent(catFilter)}` : ""}`
        ),
        apiGetJson<any[]>("/inventory/movements"),
      ]);
      setProducts(inv);
      setMovements(mov);
      setKpiTick((prev) => prev + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load inventory");
    }
  }, [query, catFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await apiPostJson("/inventory", {
        name,
        category,
        sku_batch: skuBatch,
        quantity: Number(qty),
        min_stock: Number(minStock),
        expiry_date: expiryDate,
        location,
      });
      setNotice(`Added ${name} to Pharmacy & Stores Inventory.`);
      setShowAdd(false);
      setName("");
      setSkuBatch("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add product");
    }
  };

  const handleStockMove = async (id: number, direction: "in" | "out", amount = 5) => {
    setError("");
    setNotice("");
    try {
      await apiPostJson(`/inventory/${id}/stock-${direction}`, {
        quantity: amount,
        reason: direction === "in" ? "Replenishment received" : "Issued to clinical ward",
      });
      setNotice(`Recorded stock-${direction} (${amount} units).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Stock movement blocked");
    }
  };

  const totalUnits = products.reduce((s, p) => s + p.quantity, 0);
  const lowCount = products.filter((p) => p.alerts.includes("LOW STOCK")).length;
  const outCount = products.filter((p) => p.alerts.includes("OUT OF STOCK")).length;
  const expCount = products.filter(
    (p) => p.alerts.includes("EXPIRING SOON") || p.alerts.includes("EXPIRED")
  ).length;
  const displayedProducts = products.filter((p) => {
    if (alertFilter === "low_stock") {
      return p.alerts.includes("LOW STOCK") || p.alerts.includes("OUT OF STOCK");
    }
    if (alertFilter === "expiring") {
      return p.alerts.includes("EXPIRING SOON") || p.alerts.includes("EXPIRED");
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <RoleKpiStrip
        role="PHARMACIST"
        refreshTrigger={kpiTick}
        onCardAction={(action) => {
          if (action === "low_stock") {
            setAlertFilter((prev) => (prev === "low_stock" ? "all" : "low_stock"));
          } else if (action === "expiring_soon") {
            setAlertFilter((prev) => (prev === "expiring" ? "all" : "expiring"));
          } else if (action === "cold_chain_alerts") {
            onNavigate?.("sensor");
          } else if (action === "pending_prescriptions") {
            setAlertFilter("all");
          }
        }}
      />

      {alertFilter !== "all" && (
        <div className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs text-blue-950">
          <span>
            Active Inventory Filter:{" "}
            <strong>{alertFilter === "low_stock" ? "Low / Out of Stock" : "Expiring / Expired"}</strong>{" "}
            ({displayedProducts.length} items)
          </span>
          <button
            type="button"
            onClick={() => setAlertFilter("all")}
            className="font-semibold text-blue-800 hover:underline"
          >
            Show All
          </button>
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[#D8E3F2] bg-white p-3.5">
          <p className="text-[11px] font-semibold text-[#64748B] uppercase">Total Products</p>
          <p className="mt-1 text-xl font-bold text-[#172B4D]">{products.length}</p>
        </div>
        <div className="rounded-xl border border-[#D8E3F2] bg-white p-3.5">
          <p className="text-[11px] font-semibold text-[#64748B] uppercase">Total Stock Units</p>
          <p className="mt-1 text-xl font-bold text-[#2563EB]">{totalUnits}</p>
        </div>
        <div className="rounded-xl border border-[#D99A28]/40 bg-[#D99A28]/10 p-3.5">
          <p className="text-[11px] font-semibold text-[#9a6b13] uppercase">Low / Out of Stock</p>
          <p className="mt-1 text-xl font-bold text-[#172B4D]">{lowCount + outCount}</p>
        </div>
        <div className="rounded-xl border border-[#C83F45]/30 bg-[#C83F45]/10 p-3.5">
          <p className="text-[11px] font-semibold text-[#C83F45] uppercase">Expiring / Expired</p>
          <p className="mt-1 text-xl font-bold text-[#C83F45]">{expCount}</p>
        </div>
      </div>

      {error && <div className="rounded-lg border border-[#C83F45]/40 bg-[#C83F45]/10 px-4 py-2 text-xs text-[#C83F45]">{error}</div>}
      {notice && <div className="rounded-lg border border-[#2563EB]/30 bg-[#EFF6FF] px-4 py-2 text-xs text-[#1E40AF]">{notice}</div>}

      <div className="rounded-xl border border-[#D8E3F2] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-[#2563EB]" />
            <h3 className="text-sm font-bold text-[#172B4D]">Pharmacy & Stores Inventory</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search SKU or name..."
                className="rounded-lg border border-[#D8E3F2] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="rounded-lg border border-[#D8E3F2] px-2.5 py-1.5 text-xs"
            >
              <option value="">All Categories</option>
              <option>Surgical Consumables</option>
              <option>PPE</option>
              <option>IV Fluids</option>
              <option>Cold Chain</option>
              <option>Antibiotics</option>
            </select>
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
            >
              <Plus className="h-3.5 w-3.5" /> Add Product
            </button>
          </div>
        </div>

        {showAdd && (
          <form onSubmit={handleAddProduct} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 rounded-lg border border-[#D8E3F2] bg-[#F7F9FC] p-3.5">
            <input required placeholder="Product Name" value={name} onChange={(e) => setName(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
            <input required placeholder="SKU / Batch #" value={skuBatch} onChange={(e) => setSkuBatch(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
            <input type="number" required placeholder="Qty" value={qty} onChange={(e) => setQty(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
            <input type="date" required value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
            <input placeholder="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
            <input placeholder="Location" value={location} onChange={(e) => setLocation(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
            <input type="number" placeholder="Min Stock" value={minStock} onChange={(e) => setMinStock(e.target.value)} className="rounded border border-[#D8E3F2] bg-white px-2.5 py-1.5 text-xs" />
            <button type="submit" className="rounded bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white">Save Product</button>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#D8E3F2] text-[11px] uppercase text-[#64748B]">
              <tr>
                <th className="py-2 pr-3">Code / Batch</th>
                <th className="py-2 pr-3">Product</th>
                <th className="py-2 pr-3">Stock</th>
                <th className="py-2 pr-3">Expiry & Location</th>
                <th className="py-2 pr-3">Alerts</th>
                <th className="py-2 text-right">Stock Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D8E3F2]">
              {displayedProducts.map((p) => (
                <tr key={p.id} className="hover:bg-[#F7F9FC]">
                  <td className="py-2.5 pr-3 font-mono">
                    <div className="font-semibold">{p.product_code}</div>
                    <div className="text-[10px] text-[#64748B]">{p.sku_batch}</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-[#172B4D]">{p.name}</div>
                    <div className="text-[10px] text-[#64748B]">{p.category} • {p.supplier}</div>
                  </td>
                  <td className="py-2.5 pr-3 font-bold">
                    {p.quantity} <span className="font-normal text-[#64748B]">(min {p.min_stock})</span>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div>{p.expiry_date}</div>
                    <div className="text-[10px] text-[#64748B]">{p.location}</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="flex flex-wrap gap-1">
                      {p.alerts.length === 0 ? (
                        <span className="rounded bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-bold text-[#1E40AF]">OK</span>
                      ) : (
                        p.alerts.map((al) => (
                          <span
                            key={al}
                            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              al === "EXPIRED" || al === "OUT OF STOCK"
                                ? "bg-[#C83F45]/15 text-[#C83F45]"
                                : "bg-[#D99A28]/20 text-[#9a6b13]"
                            }`}
                          >
                            <AlertTriangle className="h-2.5 w-2.5" /> {al}
                          </span>
                        ))
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 text-right space-x-1">
                    <button
                      type="button"
                      onClick={() => handleStockMove(p.id, "in", 10)}
                      className="inline-flex items-center gap-0.5 rounded bg-[#2563EB] px-2 py-1 text-[10px] font-semibold text-white"
                    >
                      <ArrowDownLeft className="h-3 w-3" /> +10
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStockMove(p.id, "out", 5)}
                      className="inline-flex items-center gap-0.5 rounded border border-[#D8E3F2] bg-white px-2 py-1 text-[10px] font-semibold text-[#172B4D] hover:bg-[#F7F9FC]"
                    >
                      <ArrowUpRight className="h-3 w-3" /> -5
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiPatchJson(`/inventory/${p.id}`, { is_archived: true });
                        await load();
                      }}
                      className="inline-flex items-center rounded border border-[#D8E3F2] p-1 text-[#64748B] hover:text-[#C83F45]"
                      title="Archive product"
                    >
                      <Archive className="h-3 w-3" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-[#D8E3F2] bg-white p-4">
        <h4 className="text-xs font-bold text-[#172B4D] mb-2">Recent Stock Movements (Audit Trail)</h4>
        <div className="space-y-1 max-h-40 overflow-y-auto text-[11px]">
          {movements.slice(0, 10).map((m) => (
            <div key={m.id} className="flex justify-between border-b border-[#D8E3F2]/60 py-1">
              <span>
                <strong>{m.action}</strong> {m.product_code} ({m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}) — {m.reason}
              </span>
              <span className="text-[#64748B]">{m.actor_name}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
