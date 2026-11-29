"use client";

import { useEffect, useRef } from "react";

export default function InvestDisclosure({ id, title, open, className = "", children }) {
  const detail = useRef(null);
  useEffect(() => {
    function revealAnchor() {
      const target = document.getElementById(window.location.hash.slice(1));
      if (target && detail.current?.contains(target)) detail.current.open = true;
    }
    revealAnchor();
    window.addEventListener("hashchange", revealAnchor);
    return () => window.removeEventListener("hashchange", revealAnchor);
  }, []);
  return <details ref={detail} id={id} open={open} className={className}>
    <summary>{title}</summary>
    {children}
  </details>;
}
