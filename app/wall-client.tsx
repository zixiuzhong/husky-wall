"use client";
import { useEffect } from "react";

export default function WallClient() {
  useEffect(() => {
    if (document.querySelector("script[data-wallpress]")) return;
    const script = document.createElement("script");
    script.type = "module";
    script.src = "/wall.js";
    script.dataset.wallpress = "true";
    document.body.appendChild(script);
  }, []);
  return null;
}
