import { describe, expect, it } from 'vitest'
import { newSuppressions } from '../suppressions'

const ROUTE_TREE = 'src/renderer/src/routeTree.gen.ts'
const NEW_ROUTE = 'const PagesPageRoute = PagesPageRouteImport.update({\n} as any)\n'

describe('casts in the generated route tree', () => {
  it('leaves the cast the route generator writes for a new route', () => {
    expect(newSuppressions(ROUTE_TREE, '', NEW_ROUTE)).toEqual([])
  })

  it('still blocks the same cast in a route file', () => {
    expect(newSuppressions('src/renderer/src/routes/pages.$page.tsx', '', NEW_ROUTE)).toHaveLength(
      1,
    )
  })

  it('still blocks any other cast in the route tree', () => {
    const edited = 'const tree = rootRouteImport as unknown as never\nconst other = {} as any\n'
    expect(newSuppressions(ROUTE_TREE, '', edited)).toHaveLength(2)
  })

  it('still blocks a new directive comment in the route tree', () => {
    expect(newSuppressions(ROUTE_TREE, '', '// @ts-nocheck\n')).toHaveLength(1)
  })
})
