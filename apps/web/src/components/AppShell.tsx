'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3,
  Camera,
  CheckSquare,
  Clock,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';

interface AppShellProps {
  employee: {
    display_name: string;
    employee_code: string;
    role: 'admin' | 'manager' | 'employee';
  };
  companyName: string;
  children: React.ReactNode;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Array<'admin' | 'manager' | 'employee'>;
}

const NAV_ITEMS: NavItem[] = [
  { href: '/', label: 'Overview', icon: LayoutDashboard, roles: ['admin', 'manager'] },
  { href: '/my-day', label: 'My Day', icon: Clock, roles: ['admin', 'manager', 'employee'] },
  { href: '/timesheet', label: 'My Timesheet', icon: FileText, roles: ['admin', 'manager', 'employee'] },
  { href: '/activity', label: 'My Activity', icon: Monitor, roles: ['admin', 'manager', 'employee'] },
  { href: '/screenshots', label: 'Screenshots', icon: Camera, roles: ['admin', 'manager', 'employee'] },
  { href: '/privacy', label: 'Privacy & Policy', icon: ShieldCheck, roles: ['admin', 'manager', 'employee'] },
  { href: '/team', label: 'Team Reviews', icon: CheckSquare, roles: ['admin', 'manager'] },
  { href: '/reports', label: 'Reports & Exports', icon: BarChart3, roles: ['admin', 'manager', 'employee'] },
  { href: '/management', label: 'Management', icon: Settings, roles: ['admin'] },
];

export function AppShell({ employee, companyName, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(employee.role));

  async function handleLogout() {
    const supabase = createBrowserSupabaseClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0f172a] text-slate-100">
      <div className="border-b border-slate-800 px-5 py-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0d9488] text-sm font-bold text-white">
            WT
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-white">WorkHourTrack</p>
            <p className="truncate text-xs text-slate-400">{companyName}</p>
          </div>
        </div>
      </div>

      <nav aria-label="Primary Navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {visibleNav.map((item) => {
          const active = pathname === item.href || (item.href !== '/' && pathname.startsWith(item.href));
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                active
                  ? 'bg-[#0d9488] text-white'
                  : 'text-slate-300 hover:bg-[#1e293b] hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-4">
        <div className="mb-3 rounded-lg bg-slate-900/80 px-3 py-2.5">
          <p className="truncate text-sm font-medium text-white">{employee.display_name}</p>
          <p className="text-xs text-slate-400">
            {employee.employee_code} · <span className="uppercase">{employee.role}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#f8fafc]">
      {/* Desktop Deep Navy Sidebar */}
      <aside className="no-print hidden w-64 shrink-0 lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileOpen(false)} />
          <div className="relative w-72 max-w-[85vw]">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
            className="relative m-3 flex h-10 w-10 items-center justify-center rounded-full bg-slate-900 text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setMobileOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
            Menu
          </button>
          <span className="text-sm font-semibold text-slate-900">WorkHourTrack</span>
          <span className="rounded bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700 uppercase">
            {employee.role}
          </span>
        </header>

        <main className="print-container mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
