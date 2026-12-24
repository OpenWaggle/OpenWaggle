import { describe, expect, it } from 'vitest'
import { parseSync } from 'vite'
import { chunkEvaluationProblems } from '../vite/chunk-evaluation-order'
import { topLevelReads } from '../vite/top-level-reads'

/**
 * The shape that blanked the window after #736: the entry loads `state`, which imports the group,
 * which imports `validation`, which reads `state`'s export at its top level before `state` runs.
 */
function cycleChunks(
  validationCode: string,
  stateCode = 'const t=1;export{t as SupportedModelId}',
) {
  return new Map([
    ['assets/index.js', 'import"./state.js";'],
    ['assets/state.js', `import{m as g}from"./group.js";${stateCode};g()`],
    ['assets/group.js', 'import{v}from"./validation.js";function m(){return v}export{m}'],
    ['assets/validation.js', validationCode],
  ])
}

function reads(code: string, names: readonly string[]) {
  return [...topLevelReads(parseSync('chunk.js', code).program, new Set(names)).read].sort()
}

describe('chunkEvaluationProblems', () => {
  it('reports a chunk that reads an import of a chunk that has not run yet', () => {
    const chunks = cycleChunks(
      'import{SupportedModelId as s}from"./state.js";const v=brand("SupportedModelId",s);export{v}',
    )

    expect(chunkEvaluationProblems(chunks, ['assets/index.js']).earlyReads).toEqual([
      {
        chunk: 'assets/validation.js',
        dependency: 'assets/state.js',
        names: ['SupportedModelId'],
        chain: [
          'assets/index.js',
          'assets/state.js',
          'assets/group.js',
          'assets/validation.js',
          'assets/state.js',
        ],
      },
    ])
  })

  it('accepts the cycle while the chunk reads the import only inside a function', () => {
    const chunks = cycleChunks(
      'import{SupportedModelId as s}from"./state.js";const v=()=>brand("SupportedModelId",s);export{v}',
    )

    expect(chunkEvaluationProblems(chunks, ['assets/index.js']).earlyReads).toEqual([])
  })

  it('accepts an early read of a function declaration, which is set before any chunk runs', () => {
    const chunks = cycleChunks(
      'import{SupportedModelId as s}from"./state.js";const v={brand:s};export{v}',
      'function t(){}export{t as SupportedModelId}',
    )

    expect(chunkEvaluationProblems(chunks, ['assets/index.js']).earlyReads).toEqual([])
  })

  it('accepts the same read when the chunks form no cycle', () => {
    const chunks = cycleChunks(
      'import{SupportedModelId as s}from"./other.js";const v=brand("SupportedModelId",s);export{v}',
    )
    chunks.set('assets/other.js', 'const t=1;export{t as SupportedModelId}')

    expect(chunkEvaluationProblems(chunks, ['assets/index.js']).earlyReads).toEqual([])
  })

  it('walks a lazy chunk after the first load, which has already run its imports', () => {
    const chunks = new Map([
      ['assets/index.js', 'import"./state.js";'],
      ['assets/state.js', 'const t=1;export{t}'],
      ['assets/lazy.js', 'import{x}from"./late.js";const y=x;export{y}'],
      [
        'assets/late.js',
        'import{y}from"./lazy.js";import{t}from"./state.js";const x=t+y;export{x}',
      ],
    ])

    expect(
      chunkEvaluationProblems(chunks, ['assets/index.js', 'assets/lazy.js']).earlyReads,
    ).toEqual([
      expect.objectContaining({
        chunk: 'assets/late.js',
        dependency: 'assets/lazy.js',
        names: ['y'],
      }),
    ])
  })
})

describe('chunkEvaluationProblems on hoisted functions', () => {
  /** `s` imports `g` first, so `g` runs before `state` is set, with `f` already bound. */
  const hoistedChunks = (gCode: string) =>
    new Map([
      ['assets/index.js', 'import"./s.js";'],
      ['assets/s.js', 'import"./g.js";const state=1;function f(){return state}export{f,state}'],
      ['assets/g.js', gCode],
    ])

  it('reports a top-level call or new of a hoisted function from a chunk that has not run', () => {
    expect(
      chunkEvaluationProblems(hoistedChunks('import{f}from"./s.js";f();'), ['assets/index.js'])
        .earlyReads,
    ).toEqual([
      {
        chunk: 'assets/g.js',
        dependency: 'assets/s.js',
        names: ['f()'],
        chain: ['assets/index.js', 'assets/s.js', 'assets/g.js', 'assets/s.js'],
      },
    ])
    expect(
      chunkEvaluationProblems(hoistedChunks('import{f as n}from"./s.js";new n'), [
        'assets/index.js',
      ]).earlyReads.map((problem) => problem.names),
    ).toEqual([['f()']])
  })

  it('accepts a hoisted function passed on as a value or re-exported', () => {
    const chunks = hoistedChunks('import{f}from"./s.js";const h={f};export{f as g,h}')

    expect(chunkEvaluationProblems(chunks, ['assets/index.js']).earlyReads).toEqual([])
  })
})

describe('chunkEvaluationProblems on two imports from one chunk', () => {
  it('reports the names of both import declarations', () => {
    const chunks = cycleChunks(
      'import{SupportedModelId as s}from"./state.js";import{Other as o}from"./state.js";const v=[s,o];export{v}',
      'const t=1,u=2;export{t as SupportedModelId,u as Other}',
    )

    expect(
      chunkEvaluationProblems(chunks, ['assets/index.js']).earlyReads.map(
        (problem) => problem.names,
      ),
    ).toEqual([['SupportedModelId', 'Other']])
  })
})

describe('chunkEvaluationProblems on a chunk it cannot parse', () => {
  it('throws with the file and the parser error instead of reporting nothing', () => {
    const chunks = new Map([
      ['assets/index.js', 'import"./s.js";'],
      ['assets/s.js', 'import{a}from"./index.js";a;?????'],
    ])

    expect(() => chunkEvaluationProblems(chunks, ['assets/index.js'])).toThrow(
      /^Could not parse assets\/s\.js to check its evaluation order: /u,
    )
  })
})

describe('chunkEvaluationProblems with acyclic chunks', () => {
  const hoistedCycle = () =>
    cycleChunks(
      'import{SupportedModelId as s}from"./state.js";const v={brand:s};export{v}',
      'function t(){}export{t as SupportedModelId}',
    )

  it('reports an acyclic chunk in a cycle even when nothing on it reads early', () => {
    const problems = chunkEvaluationProblems(
      hoistedCycle(),
      ['assets/index.js'],
      new Set(['assets/group.js']),
    )

    expect(problems).toEqual({
      earlyReads: [],
      cycles: [
        {
          chunk: 'assets/group.js',
          chain: ['assets/group.js', 'assets/validation.js', 'assets/state.js', 'assets/group.js'],
        },
      ],
    })
  })

  it('accepts the same harmless cycle when no chunk on it is named acyclic', () => {
    expect(
      chunkEvaluationProblems(hoistedCycle(), ['assets/index.js'], new Set(['assets/index.js'])),
    ).toEqual({ earlyReads: [], cycles: [] })
  })
})

describe('topLevelReads', () => {
  it('counts what runs with the module: static fields, computed keys, labeled loops', () => {
    expect(reads('class C{static f=a;[b](){return c}}', ['a', 'b', 'c'])).toEqual(['a', 'b'])
    expect(reads('l:for(;;){d;break l}', ['d', 'l'])).toEqual(['d'])
  })

  it('counts the constructor and instance fields of a class new-ed where it is written', () => {
    expect(
      reads('new class{constructor(){a}};new(class{constructor(){b}})();new class{x=c}', [
        'a',
        'b',
        'c',
      ]),
    ).toEqual(['a', 'b', 'c'])
    expect(
      reads('new class a{constructor(b){a;b}m(){c}}(1);class D{constructor(){c}}', ['a', 'b', 'c']),
    ).toEqual([])
  })

  it('reads a switch discriminant outside the scope its cases declare', () => {
    expect(reads('switch(a){case 1:let a=2;a}', ['a'])).toEqual(['a'])
  })

  it('counts the body of a function or arrow called where it is written, not a generator', () => {
    expect(reads('(function(){a})();!(()=>b)();new function(){c}', ['a', 'b', 'c'])).toEqual([
      'a',
      'b',
      'c',
    ])
    expect(reads('(function(a){var b;a;b})(1);(function*(){c})()', ['a', 'b', 'c'])).toEqual([])
  })

  it('leaves out property names, function bodies and names a block declares again', () => {
    expect(reads('x.a;({a:1});function f(){a}', ['a'])).toEqual([])
    expect(reads('try{}catch(a){a}{let b=1;b}for(const c of[])c', ['a', 'b', 'c'])).toEqual([])
    expect(reads('const{a=b}=o', ['a', 'b'])).toEqual(['b'])
  })
})
