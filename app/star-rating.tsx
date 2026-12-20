"use client";

import { useActionState } from "react";
import type { BookSlot } from "@/lib/db/schema";
import { STAR_VALUES, formatAverage, scoreCountLabel, starLabel, type RatingSummary } from "@/lib/rating-summary";
import { rateBook, type RatingFormState } from "./rating-actions";

const idle: RatingFormState = { status: "idle" };

export function StarRating({
  pickId,
  slot,
  bookTitle,
  summary,
}: {
  pickId: string;
  slot: BookSlot;
  bookTitle: string;
  summary: RatingSummary;
}) {
  const [state, action, pending] = useActionState(rateBook, idle);
  const mine = summary.viewerStars;

  return (
    <div className="rating">
      <p className="rating-summary">
        {summary.average != null && summary.count > 0 ? (
          <>
            <span className="rating-average">{formatAverage(summary.average)}</span>
            <span className="visually-hidden"> out of 5</span> · {scoreCountLabel(summary.count)}
          </>
        ) : (
          "No scores yet"
        )}
      </p>
      {mine == null ? <p className="rating-unscored">Not scored by you</p> : null}
      <form action={action} className="stars-form">
        <input type="hidden" name="pickId" value={pickId} />
        <input type="hidden" name="slot" value={slot} />
        <fieldset className="stars" disabled={pending}>
          <legend className="visually-hidden">Your score for {bookTitle}</legend>
          {STAR_VALUES.map((stars) => (
            <button
              key={stars}
              type="submit"
              name="stars"
              value={stars}
              aria-label={starLabel(stars)}
              aria-pressed={mine === stars}
              className={mine != null && stars <= mine ? "filled" : undefined}
            >
              <span aria-hidden="true">{mine != null && stars <= mine ? "\u2605" : "\u2606"}</span>
            </button>
          ))}
        </fieldset>
      </form>
      <p className="rating-status" aria-live="polite">
        {pending ? "Saving\u2026" : null}
      </p>
      {state.message && state.status !== "saved" ? (
        <p role="alert" className="rating-error">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}
