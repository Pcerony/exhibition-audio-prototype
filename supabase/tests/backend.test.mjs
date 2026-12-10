import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('admin migration protects privileged RPC and atomically invalidates reset sessions', () => {
  const sql = readFileSync('supabase/migrations/202610010001_operator_management.sql', 'utf8');
  assert.match(sql, /revoke all on function public\.admin_action/);
  assert.match(sql, /operator_profiles/);
  assert.match(sql, /invalidated_at/);
  assert.match(sql, /storage_cleanup_queue/);
  assert.match(sql, /for update/);
});
test('claim endpoint never deletes a candidate object based on a stale lookup', () => {
  const source = readFileSync('supabase/functions/public-upload-claim/handler.ts', 'utf8');
  assert.doesNotMatch(source, /\.remove\(/);
  assert.doesNotMatch(source, /removeUnclaimedObject/);
});
test('cloud claim map imports resolve without the frontend package environment', () => {
  const config = JSON.parse(readFileSync('supabase/functions/public-upload-claim/deno.json', 'utf8'));
  assert.equal(config.imports.proj4, 'npm:proj4@2.22.0');
  assert.match(readFileSync('src/domain/mapPieceAssignment.ts', 'utf8'), /from '\.\/mapPieces\.ts'/);
  assert.match(readFileSync('src/domain/mapPieces.ts', 'utf8'), /from '\.\/mapPieceVersion\.ts'/);
});
test('public placement Edge handler does not import map projection or geometry', () => {
  const source = readFileSync('supabase/functions/public-placement/handler.ts', 'utf8');
  assert.doesNotMatch(source, /\bfrom\s+['"][^'"]*(?:mapPinRecommendation|mapPieceAssignment|map-piece-geometry)/);
});
