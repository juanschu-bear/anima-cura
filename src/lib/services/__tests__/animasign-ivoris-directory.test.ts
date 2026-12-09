import test from "node:test";
import assert from "node:assert/strict";
import {
  decideIvorisDirectoryAction,
  directoryManualReviewCause,
  filteredPatientSearchIsComplete,
} from "../animasign-ivoris-directory";

test("reuses a unique narrower hit instead of creating a duplicate", () => {
  const decision = decideIvorisDirectoryAction([
    { label: "name+birthday", ids: ["a", "b", "c"] },
    { label: "email+birthday", ids: ["b"] },
    { label: "phone+birthday", ids: [] },
  ]);

  assert.equal(decision.kind, "reuse");
  assert.equal(decision.id, "b");
});

test("requires manual review when only ambiguous matches exist", () => {
  const decision = decideIvorisDirectoryAction([
    { label: "name+birthday", ids: ["a", "b"] },
    { label: "email+birthday", ids: ["a", "b"] },
    { label: "phone+birthday", ids: [] },
  ]);

  assert.equal(decision.kind, "manual_review");
});

test("allows create when every strategy returns zero hits", () => {
  const decision = decideIvorisDirectoryAction([
    { label: "name+birthday", ids: [] },
    { label: "email+birthday", ids: [] },
    { label: "phone+birthday", ids: [] },
  ]);

  assert.equal(decision.kind, "create");
});

test("a filtered patient search array is complete, any other body is not", () => {
  assert.equal(filteredPatientSearchIsComplete([]), true);
  assert.equal(filteredPatientSearchIsComplete([{ Id: "a" }]), true);
  assert.equal(filteredPatientSearchIsComplete({ patients: [] }), false);
  assert.equal(filteredPatientSearchIsComplete(null), false);
});

test("zero counts are not reported as several competing charts", () => {
  assert.equal(
    directoryManualReviewCause(["name+birthday=0", "email+birthday=0"]),
    "not_absence"
  );
  assert.equal(
    directoryManualReviewCause(["name+birthday=0", "email+birthday=2"]),
    "multiple"
  );
});

test("an empty filtered search may create, an empty non-array search may not", () => {
  assert.equal(
    decideIvorisDirectoryAction([
      { label: "name+birthday", ids: [], complete: filteredPatientSearchIsComplete([]) },
    ]).kind,
    "create"
  );
  assert.equal(
    decideIvorisDirectoryAction([
      { label: "name+birthday", ids: [], complete: filteredPatientSearchIsComplete({ items: [] }) },
    ]).kind,
    "manual_review"
  );
});

test('conflicting unique hits, incomplete searches and no executed search require review', () => {
  assert.equal(decideIvorisDirectoryAction([{ label: 'direct', ids: ['a'] }, { label: 'swapped', ids: ['b'] }]).kind, 'manual_review');
  assert.equal(decideIvorisDirectoryAction([{ label: 'directory', ids: [], complete: false }]).kind, 'manual_review');
  assert.equal(decideIvorisDirectoryAction([]).kind, 'manual_review');
});
