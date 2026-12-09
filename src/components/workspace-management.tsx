"use client";

import Link from "next/link";
import { useAuth } from "./auth-gate";

const sections = [
  { label: "成员", pages: [{ label: "用户管理", href: "/accounts" }] },
  { label: "测评分析", pages: [{ label: "服务画像", href: "/service-profile" }, { label: "评分用量", href: "/scoring-usage" }] },
  { label: "配置", pages: [{ label: "测评服务", href: "/service-settings" }, { label: "日报邮件", href: "/email-settings" }] },
];

export function WorkspaceManagementNav({ pathname }: { pathname: string }) {
  const { user } = useAuth();
  const active = sections.find(section => section.pages.some(page => page.href === pathname));
  if (!user.canManageAccounts || !active) return null;

  return <header className="workspace-management">
    <div className="workspace-management-bar">
      <strong>工作区管理</strong>
      <nav aria-label="工作区管理">
        {sections.map(section => <Link key={section.label} href={section.pages[0].href}
          aria-current={section === active ? "location" : undefined}>{section.label}</Link>)}
      </nav>
    </div>
    {active.pages.length > 1 && <nav className="workspace-management-pages" aria-label={active.label}>
      {active.pages.map(page => <Link key={page.href} href={page.href}
        aria-current={page.href === pathname ? "page" : undefined}>{page.label}</Link>)}
    </nav>}
  </header>;
}
