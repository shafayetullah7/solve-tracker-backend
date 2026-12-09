import { z } from 'zod';

/**
 * Phase 2C3 graph format. Only constrained data is accepted: no HTML,
 * Mermaid source, SVG fragments, links, scripts or external assets.
 */
const diagramId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/);
const diagramNode = z.strictObject({
  id: diagramId,
  label: z.string().trim().min(1).max(80),
  shape: z.enum(['box', 'decision', 'terminal']),
  x: z.number().int().min(60).max(940),
  y: z.number().int().min(45).max(955),
});
const diagramEdge = z.strictObject({
  from: diagramId,
  to: diagramId,
  label: z.string().trim().max(48).optional(),
});

export const diagramPayloadSchema = z.strictObject({
  title: z.string().trim().min(1).max(160),
  nodes: z.array(diagramNode).min(1).max(40),
  edges: z.array(diagramEdge).max(80),
}).superRefine((diagram, ctx) => {
  const ids = new Set<string>();
  for (const [i, node] of diagram.nodes.entries()) {
    if (ids.has(node.id)) ctx.addIssue({
      code: 'custom', path: ['nodes', i, 'id'], message: 'Duplicate diagram node ID.',
    });
    ids.add(node.id);
  }
  for (const [i, edge] of diagram.edges.entries()) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) ctx.addIssue({
      code: 'custom', path: ['edges', i], message: 'Diagram edge references a missing node.',
    });
    if (edge.from === edge.to) ctx.addIssue({
      code: 'custom', path: ['edges', i], message: 'Self-edges are not supported.',
    });
  }
});

export type DiagramPayload = z.infer<typeof diagramPayloadSchema>;
