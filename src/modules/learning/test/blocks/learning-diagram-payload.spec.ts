import { describe, expect, it } from 'vitest';
import { diagramPayloadSchema } from '../../blocks/learning-diagram-payload.js';

const valid = {
  title: 'Request pipeline',
  nodes: [
    { id: 'start', label: 'Receive request', shape: 'terminal', x: 200, y: 100 },
    { id: 'check', label: 'Authorized?', shape: 'decision', x: 500, y: 350 },
    { id: 'done', label: 'Return response', shape: 'box', x: 500, y: 700 },
  ],
  edges: [
    { from: 'start', to: 'check' },
    { from: 'check', to: 'done', label: 'Yes' },
  ],
};

describe('diagramPayloadSchema', () => {
  it('preserves a bounded structured graph and edge labels', () => {
    expect(diagramPayloadSchema.parse(valid)).toEqual(valid);
  });

  it('rejects duplicate IDs, dangling edges and self references', () => {
    expect(diagramPayloadSchema.safeParse({
      ...valid, nodes: [...valid.nodes, { ...valid.nodes[0] }],
    }).success).toBe(false);
    expect(diagramPayloadSchema.safeParse({
      ...valid, edges: [{ from: 'start', to: 'missing' }],
    }).success).toBe(false);
    expect(diagramPayloadSchema.safeParse({
      ...valid, edges: [{ from: 'start', to: 'start' }],
    }).success).toBe(false);
  });

  it('rejects HTML/SVG payloads, unknown shapes, invalid coordinates and oversize graphs', () => {
    expect(diagramPayloadSchema.safeParse({ ...valid, svg: '<svg onload=alert(1) />' }).success).toBe(false);
    expect(diagramPayloadSchema.safeParse({
      ...valid, nodes: [{ ...valid.nodes[0], html: '<script />' }],
    }).success).toBe(false);
    expect(diagramPayloadSchema.safeParse({
      ...valid, nodes: [{ ...valid.nodes[0], shape: 'iframe' }],
    }).success).toBe(false);
    expect(diagramPayloadSchema.safeParse({
      ...valid, nodes: [{ ...valid.nodes[0], x: Infinity }],
    }).success).toBe(false);
    expect(diagramPayloadSchema.safeParse({
      ...valid, nodes: Array.from({ length: 41 }, (_, i) => ({
        id: 'node' + i, label: 'Node', shape: 'box', x: 200, y: 100,
      })),
    }).success).toBe(false);
  });
});
