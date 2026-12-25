"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import LogoutButton from "./LogoutButton";
import RenameDisplayNameButton from "./RenameDisplayNameButton";

type Props = {
  username: string;
  role: "ADMIN" | "MANAGER" | "USER";
  currentDisplayName: string;
};

type IconName = "home" | "scan" | "calc" | "users" | "data" | "edit" | "logout";

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    home: "M2.25 12 11.204 3.045a1.125 1.125 0 0 1 1.592 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75",
    scan: "M3.75 4.5v-1.125c0-.621.504-1.125 1.125-1.125H6m12 0h1.125c.621 0 1.125.504 1.125 1.125V4.5m0 12v1.125c0 .621-.504 1.125-1.125 1.125H18m-12 0H4.875c-.621 0-1.125-.504-1.125-1.125V16.5M6.75 8.25h10.5v7.5H6.75z",
    calc: "M6 2.25h12a1.5 1.5 0 0 1 1.5 1.5v16.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V3.75a1.5 1.5 0 0 1 1.5-1.5ZM8.25 6.75h7.5v3h-7.5v-3ZM8.25 13.5h.008v.008H8.25V13.5Zm3.75 0h.008v.008H12V13.5Zm3.75 0h.008v.008h-.008V13.5Zm-7.5 3.75h.008v.008H8.25v-.008Zm3.75 0h.008v.008H12v-.008Zm3.75 0h.008v.008h-.008v-.008Z",
    users: "M15 19.128a9.38 9.38 0 0 0 3.75-.75 3.75 3.75 0 0 0-7.5 0c1.17.48 2.43.75 3.75.75Zm0-10.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8.25 19.128a9.38 9.38 0 0 1-3.75-.75 3.75 3.75 0 0 1 7.5 0 9.38 9.38 0 0 1-3.75.75Zm0-10.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    data: "M3.75 3.75h16.5v5.25H3.75zM3.75 10.5h16.5v4.5H3.75zM3.75 16.5h16.5v3.75H3.75z",
    edit: "m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.77a4.5 4.5 0 0 1-1.897 1.13l-3.12.936.936-3.12a4.5 4.5 0 0 1 1.13-1.897L16.862 4.487ZM19.5 7.125 16.875 4.5",
    logout: "M15.75 9V5.625c0-.621-.504-1.125-1.125-1.125h-9.75c-.621 0-1.125.504-1.125 1.125v12.75c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V15M12 9l3 3m0 0-3 3m3-3H8.25",
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export default function ModuleMenu({ username, role, currentDisplayName }: Props) {
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const router = useRouter();
  const home = pathname === "/dashboard";
  const scan = pathname.startsWith("/dashboard/scan");
  const calc = pathname.startsWith("/dashboard/date-calculator");
  const closeMenu = () => setOpen(false);

  useEffect(() => {
    router.prefetch("/dashboard");
    router.prefetch("/dashboard/scan");
    router.prefetch("/dashboard/date-calculator");
    if (role === "ADMIN" || role === "MANAGER") {
      router.prefetch("/dashboard/users");
    }
    if (role === "ADMIN") {
      router.prefetch("/dashboard/catalog");
    }
  }, [router, role]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") closeMenu(); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="module-menu" ref={menuRef}>
      <button type="button" className="module-menu-trigger" aria-label="Mở menu chức năng" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="module-menu-icon"><i /><i /><i /></span> MENU
      </button>
      {open && <nav className={`module-menu-panel${collapsed ? " is-collapsed" : ""}`} aria-label="Menu chức năng">
        <header className="module-menu-heading">
          <span className="module-menu-mark" aria-hidden="true">H</span>
          <span className="module-menu-heading-copy"><strong>HSD MANAGER</strong><small>{currentDisplayName || username} · {role}</small></span>
        </header>
        <p className="module-menu-section-label">MODULE</p>
        <Link href="/dashboard" title="Quản lý HSD" aria-current={home ? "page" : undefined} className={`module-menu-link${home ? " active" : ""}`} onClick={closeMenu}><Icon name="home" /><span>Quản lý HSD</span><small>AUTO CHECK DATE</small></Link>
        <Link href="/dashboard/scan" title="Quét mã sản phẩm" aria-current={scan ? "page" : undefined} className={`module-menu-link${scan ? " active" : ""}`} onClick={closeMenu}><Icon name="scan" /><span>Quét mã sản phẩm</span><small>SCAN BARCODE</small></Link>
        <Link href="/dashboard/date-calculator" title="Tính date" aria-current={calc ? "page" : undefined} className={`module-menu-link${calc ? " active" : ""}`} onClick={closeMenu}><Icon name="calc" /><span>Tính date</span><small>CHECK DATE %</small></Link>
        {(role === "ADMIN" || role === "MANAGER") && <>
          <p className="module-menu-section-label">QUẢN TRỊ</p>
          <Link href="/dashboard/users" title={role === "ADMIN" ? "Tài khoản" : "Nhân viên"} aria-current={pathname.startsWith("/dashboard/users") ? "page" : undefined} className={`module-menu-link${pathname.startsWith("/dashboard/users") ? " active" : ""}`} onClick={closeMenu}><Icon name="users" /><span>{role === "ADMIN" ? "Tài khoản" : "Nhân viên"}</span></Link>
        </>}
        {role === "ADMIN" && <Link href="/dashboard/catalog" title="DATA sản phẩm" aria-current={pathname.startsWith("/dashboard/catalog") ? "page" : undefined} className={`module-menu-link${pathname.startsWith("/dashboard/catalog") ? " active" : ""}`} onClick={closeMenu}><Icon name="data" /><span>DATA sản phẩm</span></Link>}
        <hr className="module-menu-divider" />
        <div className="module-menu-action"><Icon name="edit" /><RenameDisplayNameButton currentDisplayName={currentDisplayName} className="module-menu-action-button" /></div>
        <div className="module-menu-action"><Icon name="logout" /><LogoutButton className="module-menu-action-button is-logout" /></div>
        <button type="button" className="module-menu-collapse" aria-label={collapsed ? "Mở rộng menu" : "Thu gọn menu"} aria-expanded={!collapsed} onClick={() => setCollapsed((value) => !value)}><span aria-hidden="true">{collapsed ? "›" : "‹"}</span><span className="module-menu-collapse-copy">{collapsed ? "Mở rộng" : "Thu gọn"}</span></button>
      </nav>}
    </div>
  );
}
