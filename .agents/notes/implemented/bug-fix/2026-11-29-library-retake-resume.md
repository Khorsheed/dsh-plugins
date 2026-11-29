# Agent Note: Resume a saved station retake

Status: implemented

## Problem

The chapter quiz showed only the mistakes and a button that made a new retake. A retake with answers saved on another device had no link in that tab.

## Decision

On request, the assessment list includes progress for the newest unfinished retake with durable answers in the current station and book. The chapter quiz opens its existing assessment ID. Starting a retake through other entry points can also reuse an unfinished paper when the scope and requested question origins match.

## Alternatives considered

**Load each full sitting in the browser.** Handwritten answers can be large. The station needs only an assessment ID, counts and a timestamp until the paper opens.

## Consequences

Existing retakes can be restored without backfilling data. Papers with a different station, book, or subset of misses are kept distinct. Tests cover an already saved paper, a newer empty paper, and reopening from the chapter quiz.
