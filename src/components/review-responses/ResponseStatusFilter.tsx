// AI-assisted: see ai-transcripts/2026-12-02_bansipatel_S3-G-006_codex.md.
import { useId } from "react";
import type { ResponseStatusFilter as ResponseStatusFilterValue } from "@/types/review-response";

const FILTER_OPTIONS: { value: ResponseStatusFilterValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "none", label: "No response" },
  { value: "draft", label: "Draft" },
  { value: "ready_to_post", label: "Ready to Post" },
  { value: "manually_posted", label: "Manually Posted" },
];

export type ResponseStatusFilterProps = {
  value: ResponseStatusFilterValue;
  onChange: (value: ResponseStatusFilterValue) => void;
  disabled?: boolean;
};

export function ResponseStatusFilter({
  value,
  onChange,
  disabled = false,
}: ResponseStatusFilterProps) {
  const filterId = useId();

  return (
    <div className="grid gap-1">
      <label className="text-sm font-medium" htmlFor={filterId}>
        Filter by response status
      </label>
      <select
        id={filterId}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as ResponseStatusFilterValue)}
        className="flex h-10 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        {FILTER_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
