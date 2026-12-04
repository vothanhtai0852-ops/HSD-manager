"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Product = {
  id: string;
  product_code: string;
  product_name: string;
  quantity: number;
  manufacture_date: string | null;
  expiry_date: string | null;
  note: string | null;
  warehouse: string;
};

function dateLabel(value: string | null) {
  if (!value) return "Chưa cập nhật";
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

export default function WarehouseClient() {
  const [products, setProducts] = useState<Product[]>([]);
  const [deltas, setDeltas] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pendingRef = useRef<Record<string, number>>({});
  const quantitiesRef = useRef<Record<string, number>>({});

  const refresh = useCallback(async () => {
    const response = await fetch("/api/warehouse", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Không tải được tồn kho.");
    if (Object.keys(pendingRef.current).length > 0) return;
    const rows: Product[] = data.products ?? [];
    quantitiesRef.current = Object.fromEntries(rows.map((row) => [row.id, row.quantity]));
    setProducts(rows);
  }, []);

  useEffect(() => {
    void refresh()
      .catch((err) => setError(err instanceof Error ? err.message : "Không tải được tồn kho."))
      .finally(() => setLoading(false));
  }, [refresh]);

  const filteredProducts = products.filter((product) =>
    `${product.product_name} ${product.product_code} ${product.note ?? ""} ${product.warehouse}`
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase())
  );

  async function adjust(product: Product, sign: 1 | -1) {
    const count = Number(deltas[product.id] ?? "1");
    if (!Number.isInteger(count) || count < 1) {
      setError("Nhập số lượng nguyên lớn hơn 0.");
      return;
    }
    const delta = sign * count;
    const current = quantitiesRef.current[product.id] ?? product.quantity;
    if (delta < 0 && count > current) {
      setError("Số lượng trong kho không đủ để trừ.");
      return;
    }

    setError("");
    quantitiesRef.current[product.id] = current + delta;
    setProducts((rows) => rows.map((row) => row.id === product.id ? { ...row, quantity: row.quantity + delta } : row));
    pendingRef.current = { ...pendingRef.current, [product.id]: (pendingRef.current[product.id] ?? 0) + 1 };
    setPending(pendingRef.current);

    try {
      const response = await fetch("/api/warehouse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: product.id, delta }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Không cập nhật được số lượng kho.");
    } catch (err) {
      quantitiesRef.current[product.id] = (quantitiesRef.current[product.id] ?? current + delta) - delta;
      setProducts((rows) => rows.map((row) => row.id === product.id ? { ...row, quantity: row.quantity - delta } : row));
      setError(err instanceof Error ? err.message : "Không cập nhật được số lượng kho.");
    } finally {
      const remaining = Math.max(0, (pendingRef.current[product.id] ?? 1) - 1);
      const nextPending = { ...pendingRef.current };
      if (remaining) nextPending[product.id] = remaining;
      else delete nextPending[product.id];
      pendingRef.current = nextPending;
      setPending(nextPending);
      if (!remaining) void refresh().catch(() => {});
    }
  }

  return (
    <section className="warehouse-module">
      <div className="warehouse-module-heading">
        <div>
          <span className="warehouse-eyebrow">TỒN KHO CHUNG</span>
          <h2>Sản phẩm trong kho</h2>
          <p className="kk-muted">NSX, HSD và ghi chú luôn hiển thị cùng sản phẩm để dễ đối chiếu.</p>
        </div>
        <span className="warehouse-count">{products.length} sản phẩm</span>
      </div>

      {error && <p className="status-message status-error" role="alert">{error}</p>}

      <label className="warehouse-search">
        <span aria-hidden="true">⌕</span>
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo tên, mã sản phẩm hoặc kho" aria-label="Tìm sản phẩm trong kho" />
      </label>

      {loading ? (
        <div className="warehouse-empty" aria-live="polite">Đang tải tồn kho…</div>
      ) : products.length === 0 ? (
        <div className="warehouse-empty"><strong>Chưa có sản phẩm trong kho</strong><span>Tạo tài khoản WAREHOUSE và thêm sản phẩm để bắt đầu quản lý tồn.</span></div>
      ) : filteredProducts.length === 0 ? (
        <div className="warehouse-empty"><strong>Không tìm thấy sản phẩm</strong><span>Thử từ khóa khác.</span></div>
      ) : (
        <div className="warehouse-table-wrap">
          <table className="warehouse-table">
            <thead><tr><th>Sản phẩm</th><th>NSX / HSD</th><th>Ghi chú</th><th>Kho</th><th>Tồn hiện tại</th><th>Điều chỉnh tồn</th></tr></thead>
            <tbody>
              {filteredProducts.map((product) => (
                <tr key={product.id}>
                  <td><div className="warehouse-product-name"><strong>{product.product_name}</strong><span>{product.product_code}</span></div></td>
                  <td><div className="warehouse-dates"><span><b>NSX</b>{dateLabel(product.manufacture_date)}</span><span><b>HSD</b>{dateLabel(product.expiry_date)}</span></div></td>
                  <td><span className="warehouse-note" title={product.note || undefined}>{product.note?.trim() || "—"}</span></td>
                  <td><span className="warehouse-location">{product.warehouse}</span></td>
                  <td><strong className="warehouse-quantity">{product.quantity}</strong></td>
                  <td>
                    <div className="warehouse-adjust">
                      <input aria-label={`Số lượng điều chỉnh ${product.product_name}`} type="number" min="1" step="1" value={deltas[product.id] ?? "1"} onChange={(event) => setDeltas((old) => ({ ...old, [product.id]: event.target.value }))} />
                      <button className="warehouse-take" type="button" onClick={() => void adjust(product, -1)}>Lấy ra</button>
                      <button className="warehouse-add" type="button" onClick={() => void adjust(product, 1)}>Nhập thêm</button>
                    </div>
                    {pending[product.id] > 0 && <span className="warehouse-sync" aria-live="polite">Đang đồng bộ {pending[product.id]} thao tác…</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
