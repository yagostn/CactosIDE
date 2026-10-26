import { createContext, useContext } from 'react';

export type CanvasEdgeActions = { updateEdge: (id: string, patch: { label?: string }) => void; removeEdges: (ids: string[]) => void };
const noop = () => undefined;
export const CanvasEdgeContext = createContext<CanvasEdgeActions>({ updateEdge: noop, removeEdges: noop });
export const useCanvasEdgeActions = () => useContext(CanvasEdgeContext);
