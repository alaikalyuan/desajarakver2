"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import type { UserProfile, UserRole } from "@/lib/auth";
import {
  fetchBrowserUserProfile,
  hasSupabaseAuthCookie,
} from "@/lib/supabase/client-profile";

interface AuthCtaLinkProps {
  defaultHref: string;
  defaultLabel: string;
  signedInHref: string | Record<UserRole, string>;
  signedInLabel: string | Record<UserRole, string>;
  className?: string;
  labelClassName?: string;
  prefix?: ReactNode;
}

export function AuthCtaLink({
  defaultHref,
  defaultLabel,
  signedInHref,
  signedInLabel,
  className,
  labelClassName,
  prefix,
}: AuthCtaLinkProps) {
  const [user, setUser] = useState<UserProfile | null>(null);

  useEffect(() => {
    if (!hasSupabaseAuthCookie()) return;
    let active = true;
    fetchBrowserUserProfile().then((profile) => {
      if (active && profile) {
        setUser(profile);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const href = user
    ? typeof signedInHref === "string"
      ? signedInHref
      : signedInHref[user.role]
    : defaultHref;

  const label = user
    ? typeof signedInLabel === "string"
      ? signedInLabel
      : signedInLabel[user.role]
    : defaultLabel;

  if (prefix) {
    return (
      <Link className={className} href={href}>
        {prefix}
        <span className={labelClassName}>{label}</span>
      </Link>
    );
  }

  return (
    <Link className={className} href={href}>
      {label}
    </Link>
  );
}
