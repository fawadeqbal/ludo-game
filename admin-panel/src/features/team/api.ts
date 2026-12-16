"use client";

import { useQuery } from "@tanstack/react-query";

import { rpc } from "@/lib/api/client";
import type { PermissionGroup, Role, Staff } from "@/lib/api/types";

export interface StaffSessionRow {
  id: string;
  userAgent: string | null;
  ip: string | null;
  aal: string | null;
  signedInAt: string;
  lastUsedAt: string | null;
}

export type StaffDetail = Staff & { sessions: StaffSessionRow[] };

export interface StaffFilter {
  q: string;
  status: string;
  roleId: string;
}

export const teamKeys = {
  all: ["team"] as const,
  staff: (q: StaffFilter) => ["team", "staff", q] as const,
  member: (id: string) => ["team", "member", id] as const,
  roles: ["team", "roles"] as const,
  permissions: ["team", "permissions"] as const,
};

export const useStaff = (f: StaffFilter) => useQuery({ queryKey: teamKeys.staff(f), queryFn: ({ signal }) => rpc<Staff[]>("admin_staff_list", { p_q: f.q, p_status: f.status, p_role: f.roleId }, { signal }) });
export const useStaffMember = (id: string) => useQuery({ queryKey: teamKeys.member(id), queryFn: ({ signal }) => rpc<StaffDetail>("admin_staff_get", { p_id: id }, { signal }), enabled: !!id });
export const useRoles = () => useQuery({ queryKey: teamKeys.roles, queryFn: ({ signal }) => rpc<Role[]>("admin_roles_list", undefined, { signal }) });
export const usePermissionCatalog = () => useQuery({ queryKey: teamKeys.permissions, queryFn: ({ signal }) => rpc<PermissionGroup[]>("admin_permissions", undefined, { signal }), staleTime: Infinity });

export const staffHref = (id: string) => `/team/member/?id=${id}`;
