// @ts-nocheck - tests pass inputs outside the JSDoc types on purpose (string ids as ManifoldCAD uses, null, ...)
import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser'
import { Zip, ZipDeflate, unzipSync } from 'fflate'
import * as assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { to3dmodel, to3dmodelChunks, to3dmodelSimple, to3mfZipContent, to3mfZipContentSimple } from '../index.js'
import { genItem } from '../src/makeItem.js'
import { genModel } from '../src/pushHeader.js'
import { genObjectWithComponents } from '../src/pushObjectComponent.js'
import { genObjectWithMesh } from '../src/pushObjectMesh.js'

/**
 * The XMLBuilder based serializer that to3dmodelChunks replaced, kept here as a reference.
 * @param {import('../index.js').To3MF} options
 */
function referenceTo3dmodel({ meshes = [], components = [], items = [], precision = 17, header }) {
  const data = {
    '?xml': { '@_version': '1.0', '@_encoding': 'UTF-8' },
    model: genModel(
      header ?? {},
      {
        object: [
          ...meshes.map(({ id, vertices, indices, name }) => genObjectWithMesh(id, vertices, indices, precision, name)),
          ...components.map(({ id, children, name }) => genObjectWithComponents(id, children, name)),
        ],
      },
      { item: items.map(v => genItem(v.objectID, v.transform)) },
    ),
  }
  const builder = new XMLBuilder({
    ignoreAttributes: false,
    format: true,
    suppressEmptyNode: true,
    suppressBooleanAttributes: false,
  })
  return builder.build(data)
}

/** Parse with every element as an array and attributes without prefix, entities decoded */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  isArray: (name, jpath, isLeafNode, isAttribute) => !isAttribute,
})
/** @param {string} xml */
const parse = xml => parser.parse(xml)

/** Number format allowed by the 3MF core schema (ST_Number) */
const ST_NUMBER = /^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/

const DATE = new Date(Date.UTC(2024, 0, 2))
const T = (x = 0, y = 0, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]

const tetrahedron = () => ({
  vertices: new Float32Array([0, 0, 0, 1.5, 0, 0, 0, 2.25, 0, 0, 0, -0.1]),
  indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
})

/** grid of 2 * n * n triangles */
function grid(n) {
  const vertices = new Float32Array((n + 1) * (n + 1) * 3)
  for (let y = 0, p = 0; y <= n; y++) {
    for (let x = 0; x <= n; x++) {
      vertices[p++] = x / 3
      vertices[p++] = y / 7
      vertices[p++] = Math.sin(x * y)
    }
  }
  const indices = new Uint32Array(n * n * 6)
  for (let y = 0, p = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x
      indices.set([a, a + 1, a + n + 2, a, a + n + 2, a + n + 1], p)
      p += 6
    }
  }
  return { vertices, indices }
}

/** @param {number} seed */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('to3dmodel', () => {
  it('matches the XMLBuilder serializer for generated models', () => {
    const rnd = random(3)
    const int = n => Math.floor(rnd() * n)
    const pick = arr => arr[int(arr.length)]
    const pieces = ['a', 'Z', '1', ' ', '&', '<', '>', '"', "'", '\n', '\t', 'é', '😀', 'true', '&amp;', ']]>']
    const text = () => Array.from({ length: int(6) }, () => pick(pieces)).join('')
    const name = () => (rnd() < 0.3 ? pick([undefined, null, '']) : text())
    const matrix = () => (rnd() < 0.5 ? undefined : Array.from({ length: 16 }, () => (rnd() - 0.5) * 100))

    for (let run = 0; run < 300; run++) {
      const objectCount = int(5)
      const meshes = Array.from({ length: int(4) }, (_, i) => {
        const vertices = new Float32Array(int(8) * 3).map(
          () => (rnd() - 0.5) * 10 ** int(12) * (rnd() < 0.1 ? 1e-9 : 1),
        )
        const indices = new Uint32Array(int(8) * 3).map(() => int(1e6))
        return { id: rnd() < 0.5 ? i + 1 : `${i + 1}`, vertices, indices, name: name() }
      })
      const components = Array.from({ length: objectCount }, (_, i) => ({
        id: meshes.length + i + 1,
        name: name(),
        children: Array.from({ length: int(4) }, () => {
          const transform = matrix()
          return {
            objectID: 1 + int(10),
            transform: transform && rnd() < 0.5 ? transform.map(n => n.toFixed(7)) : transform,
          }
        }),
      }))
      const header = {}
      for (const key of ['title', 'author', 'description', 'copyright', 'license', 'application']) {
        if (rnd() < 0.5) header[key] = rnd() < 0.2 ? null : text()
      }
      if (rnd() < 0.3) header.rating = rnd() < 0.5 ? int(5) : text()
      if (rnd() < 0.3) header.unit = pick(['micron', 'inch', 'meter'])
      header.creationDate = DATE
      header.modificationDate = new Date(Date.UTC(2020, int(12), 1 + int(28)))

      const model = {
        meshes,
        components,
        items: Array.from({ length: int(4) }, () => ({ objectID: 1 + int(10), transform: matrix() })),
        precision: rnd() < 0.3 ? undefined : 1 + int(21),
        header,
      }
      const expected = referenceTo3dmodel(model)
      assert.equal(to3dmodel(model), expected, `run ${run}`)
      const chunkSize = 1 + int(300)
      assert.equal([...to3dmodelChunks(model, { chunkSize })].join(''), expected, `run ${run}, chunkSize ${chunkSize}`)
    }
  })

  it('matches the XMLBuilder serializer for an empty model and default options', () => {
    const model = { meshes: [], items: [], header: { creationDate: DATE, modificationDate: DATE } }
    assert.equal(to3dmodel(model), referenceTo3dmodel(model))
    // header is optional
    assert.equal(to3dmodel({ meshes: [], items: [] }), referenceTo3dmodel({ meshes: [], items: [] }))
  })
})

describe('geometry', () => {
  it('writes vertices with the requested precision and triangles as given', () => {
    const { vertices, indices } = tetrahedron()
    const xml = to3dmodel({ meshes: [{ id: 1, vertices, indices }], items: [{ objectID: 1 }], precision: 7 })
    const mesh = parse(xml).model[0].resources[0].object[0].mesh[0]
    const xyz = mesh.vertices[0].vertex.flatMap(v => [v.x, v.y, v.z])
    assert.deepEqual(
      xyz,
      Array.from(vertices, v => v.toPrecision(7)),
    )
    const triangles = mesh.triangles[0].triangle.flatMap(t => [t.v1, t.v2, t.v3])
    assert.deepEqual(triangles, Array.from(indices, String))
  })

  it('round-trips Float32 coordinates exactly with the default precision', () => {
    const { vertices, indices } = grid(10)
    const xml = to3dmodel({ meshes: [{ id: 1, vertices, indices }], items: [{ objectID: 1 }] })
    const values = [...xml.matchAll(/ [xyz]="([^"]+)"/g)].map(m => m[1])
    assert.equal(values.length, vertices.length)
    values.forEach((value, i) => {
      assert.match(value, ST_NUMBER)
      assert.equal(Math.fround(Number(value)), vertices[i])
    })
    assert.equal(xml.match(/<triangle /g).length, indices.length / 3)
  })

  it('writes numbers that the 3MF schema accepts for very small and large coordinates', () => {
    const vertices = new Float32Array([1e-9, -3e30, 0, -0, 123456.789, 1e-45])
    const xml = to3dmodel({
      meshes: [{ id: 1, vertices, indices: new Uint32Array([0, 1, 1]) }],
      items: [],
      precision: 7,
    })
    for (const [, value] of xml.matchAll(/ [xyz]="([^"]+)"/g)) assert.match(value, ST_NUMBER)
  })

  it('writes empty vertex and triangle lists as empty elements', () => {
    const xml = to3dmodel({ meshes: [{ id: 1, vertices: new Float32Array(), indices: new Uint32Array() }], items: [] })
    assert.match(xml, /<mesh>\n {8}<vertices\/>\n {8}<triangles\/>\n {6}<\/mesh>/)
  })
})

describe('components and build items', () => {
  const { vertices, indices } = tetrahedron()
  const model = {
    meshes: [
      { id: 1, vertices, indices, name: 'part' },
      { id: '2', vertices, indices },
    ],
    components: [
      { id: 3, name: 'child', children: [{ objectID: 1, transform: T(1, 2, 3) }, { objectID: '2' }] },
      // Manifold passes the transform as strings to control number formatting
      { id: '4', name: 'parent', children: [{ objectID: 3, transform: T(0.5, 0, -2).map(n => n.toFixed(7)) }] },
      { id: 5, children: [] },
    ],
    items: [{ objectID: '4' }, { objectID: 1, transform: T(-5, 0, 0) }],
  }
  const resources = parse(to3dmodel(model)).model[0].resources

  it('writes every object, in order, in one resources element', () => {
    assert.equal(resources.length, 1)
    assert.deepEqual(
      resources[0].object.map(o => [o.id, o.name]),
      [
        ['1', 'part'],
        ['2', undefined],
        ['3', 'child'],
        ['4', 'parent'],
        ['5', undefined],
      ],
    )
    assert.ok(resources[0].object[0].mesh && resources[0].object[1].mesh)
  })

  it('writes component references and 3x4 transforms', () => {
    const [, , child, parent, empty] = resources[0].object
    assert.deepEqual(child.components[0].component, [
      { objectid: '1', transform: '1 0 0 0 1 0 0 0 1 1 2 3' },
      { objectid: '2' },
    ])
    assert.deepEqual(parent.components[0].component, [
      {
        objectid: '3',
        transform:
          '1.0000000 0.0000000 0.0000000 0.0000000 1.0000000 0.0000000 0.0000000 0.0000000 1.0000000 0.5000000 0.0000000 -2.0000000',
      },
    ])
    assert.deepEqual(empty.components, [''])
  })

  it('writes build items with optional transforms', () => {
    const build = parse(to3dmodel(model)).model[0].build[0]
    assert.deepEqual(build.item, [{ objectid: '4' }, { objectid: '1', transform: '1 0 0 0 1 0 0 0 1 -5 0 0' }])
    assert.match(to3dmodel({ meshes: [], items: [] }), /\n {2}<build\/>\n<\/model>\n$/)
  })
})

describe('metadata', () => {
  const header = {
    unit: /** @type {const} */ ('inch'),
    title: 'Nut & washer <M3>',
    author: 'A. "Quote" O\'Brien',
    description: '',
    copyright: '© 2024',
    license: 'CC-BY-4.0',
    rating: 5,
    application: 'app',
    creationDate: DATE,
    modificationDate: new Date(Date.UTC(2024, 5, 30, 23, 59)),
  }

  it('writes header fields as named metadata, escaped', () => {
    const xml = to3dmodel({ meshes: [], items: [], header })
    assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<model unit="inch" xml:lang="en-US" /)
    const metadata = parse(xml).model[0].metadata.map(m => [m.name, m['#text']])
    assert.deepEqual(metadata, [
      ['slic3rpe:Version3mf', '1'],
      ['Title', 'Nut & washer <M3>'],
      ['Designer', 'A. "Quote" O\'Brien'],
      ['Description', undefined],
      ['Copyright', '© 2024'],
      ['LicenseTerms', 'CC-BY-4.0'],
      ['Rating', '5'],
      ['Application', 'app'],
      ['CreationDate', '2024-01-02'],
      ['ModificationDate', '2024-06-30'],
    ])
    assert.ok(xml.includes('<metadata name="Title">Nut &amp; washer &lt;M3&gt;</metadata>'))
    assert.ok(xml.includes('<metadata name="Description"/>'))
  })

  it('uses millimeter and the current date by default', () => {
    const before = new Date().toISOString().slice(0, 10)
    const xml = to3dmodel({ meshes: [], items: [] })
    const after = new Date().toISOString().slice(0, 10)
    assert.match(xml, /<model unit="millimeter" /)
    const dates = parse(xml).model[0].metadata.filter(m => m.name.endsWith('Date'))
    assert.equal(dates.length, 2)
    for (const date of dates) assert.ok(date['#text'] === before || date['#text'] === after)
  })

  it('skips header fields that are undefined', () => {
    const xml = to3dmodel({ meshes: [], items: [], header: { title: undefined, author: undefined } })
    assert.equal(XMLValidator.validate(xml), true)
    assert.deepEqual(
      parse(xml).model[0].metadata.map(m => m.name),
      ['slic3rpe:Version3mf', 'CreationDate', 'ModificationDate'],
    )
  })
})

describe('to3dmodelChunks', () => {
  const { vertices, indices } = grid(60)
  const model = {
    meshes: [{ id: 1, vertices, indices }],
    components: [{ id: 2, children: [{ objectID: 1, transform: T(1, 1, 1) }] }],
    items: [{ objectID: 2 }],
    header: { creationDate: DATE, modificationDate: DATE },
  }

  it('yields chunks of about chunkSize that join to the same XML', () => {
    const chunkSize = 4096
    const chunks = [...to3dmodelChunks(model, { chunkSize })]
    assert.equal(chunks.join(''), to3dmodel(model))
    assert.ok(chunks.length > 10)
    const longestLine = Math.max(
      ...to3dmodel(model)
        .split('\n')
        .map(line => line.length + 1),
    )
    chunks.forEach((chunk, i) => {
      assert.ok(chunk.length < chunkSize + longestLine, `chunk ${i} is ${chunk.length}`)
      if (i < chunks.length - 1) assert.ok(chunk.length >= chunkSize, `chunk ${i} is ${chunk.length}`)
    })
  })

  it('uses 64 KiB chunks by default', () => {
    const chunks = [...to3dmodelChunks(model)]
    assert.ok(chunks.length > 1)
    assert.ok(chunks.slice(0, -1).every(chunk => chunk.length >= 65536 && chunk.length < 65536 + 100))
  })

  it('reads the mesh only as chunks are requested', () => {
    let reads = 0
    const counted = new Proxy(vertices, {
      get(target, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++
        const value = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    const chunks = to3dmodelChunks({ ...model, meshes: [{ id: 1, vertices: counted, indices }] }, { chunkSize: 4096 })
    assert.equal(reads, 0)
    chunks.next()
    assert.ok(reads > 0 && reads < vertices.length / 10, `${reads} of ${vertices.length} values read`)
  })

  it('works with a chunk size of one', () => {
    const small = { meshes: [{ id: 1, ...tetrahedron() }], items: [{ objectID: 1 }], header: model.header }
    const chunks = [...to3dmodelChunks(small, { chunkSize: 1 })]
    assert.equal(chunks.join(''), to3dmodel(small))
  })

  it('rejects invalid chunk sizes', () => {
    for (const chunkSize of [0, -1, NaN]) {
      assert.throws(() => to3dmodelChunks(model, { chunkSize }).next(), RangeError)
    }
  })

  it('can be compressed incrementally into a 3mf', () => {
    const parts = []
    const zip = new Zip((err, data) => {
      if (err) throw err
      parts.push(data)
    })
    const encoder = new TextEncoder()
    const entry = new ZipDeflate('3D/3dmodel.model')
    entry.mtime = DATE
    zip.add(entry)
    for (const chunk of to3dmodelChunks(model)) entry.push(encoder.encode(chunk))
    entry.push(new Uint8Array(0), true)
    zip.end()

    const archive = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    parts.reduce((offset, p) => (archive.set(p, offset), offset + p.length), 0)
    const xml = new TextDecoder().decode(unzipSync(archive)['3D/3dmodel.model'])
    assert.equal(xml, to3dmodel(model))
  })
})

describe('non-ASCII text', () => {
  const { vertices, indices } = tetrahedron()
  // accents, CJK, emoji and other characters outside the BMP (surrogate pairs), combining marks, ZWJ sequences
  const texts = ['café', 'Zoë Ångström', '日本語の部品', '😀', '🧩 part 𝔸', 'e\u0301', '👩‍👩‍👧', 'Ελληνικά & <ünï>']
  const model = {
    meshes: texts.map((name, i) => ({ id: i + 1, vertices, indices, name })),
    components: texts.map((name, i) => ({
      id: 100 + i,
      name,
      children: [{ objectID: i + 1 }, { objectID: i + 1, transform: T(i) }],
    })),
    items: texts.map((_, i) => ({ objectID: 100 + i })),
    header: {
      title: texts.join(' '),
      author: '😀😀',
      description: '中文描述',
      copyright: '© 2024 Zoë',
      license: '𝔸',
      application: 'app ✓',
      creationDate: DATE,
      modificationDate: DATE,
    },
  }
  const encoder = new TextEncoder()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  /** a high surrogate not followed by a low one, or a low surrogate not preceded by a high one */
  const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
  /** @param {Uint8Array[]} arrays */
  const concat = arrays => {
    const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0))
    arrays.reduce((offset, a) => (out.set(a, offset), offset + a.length), 0)
    return out
  }

  it('writes names and metadata unchanged', () => {
    const xml = to3dmodel(model)
    assert.equal(xml, referenceTo3dmodel(model))
    assert.equal(XMLValidator.validate(xml), true)
    const parsed = parse(xml).model[0]
    assert.deepEqual(
      parsed.resources[0].object.map(o => o.name),
      [...texts, ...texts],
    )
    const metadata = Object.fromEntries(parsed.metadata.map(m => [m.name, m['#text']]))
    assert.equal(metadata.Title, texts.join(' '))
    assert.equal(metadata.Designer, '😀😀')
    assert.equal(metadata.Description, '中文描述')
    assert.equal(metadata.Copyright, '© 2024 Zoë')
    assert.equal(metadata.LicenseTerms, '𝔸')
    assert.equal(metadata.Application, 'app ✓')
  })

  it('never splits a character between chunks, so chunks can be UTF-8 encoded one by one', () => {
    const xml = to3dmodel(model)
    for (const chunkSize of [1, 2, 3, 7, 64, 65536]) {
      const chunks = [...to3dmodelChunks(model, { chunkSize })]
      assert.equal(chunks.join(''), xml)
      chunks.forEach((chunk, i) => {
        // chunks end after a complete line
        assert.ok(chunk.endsWith('\n'), `chunk ${i} with chunkSize ${chunkSize}`)
        assert.doesNotMatch(chunk, LONE_SURROGATE, `chunk ${i} with chunkSize ${chunkSize}`)
      })
      const bytes = concat(chunks.map(chunk => encoder.encode(chunk)))
      assert.deepEqual(bytes, encoder.encode(xml), `chunkSize ${chunkSize}`)
      assert.equal(decoder.decode(bytes), xml)
    }
  })

  it('can be encoded into a small reused buffer with encodeInto', () => {
    const xml = to3dmodel(model)
    const buffer = new Uint8Array(5) // room for one 4 byte character, but often not for the next one
    const parts = []
    for (const chunk of to3dmodelChunks(model, { chunkSize: 7 })) {
      for (let rest = chunk; rest.length > 0; ) {
        const { read, written } = encoder.encodeInto(rest, buffer)
        assert.ok(read > 0)
        parts.push(buffer.slice(0, written))
        rest = rest.slice(read)
      }
    }
    assert.equal(decoder.decode(concat(parts)), xml)
  })

  it('encodes lone surrogates in the input the same way chunk by chunk as all at once', () => {
    const broken = {
      ...model,
      meshes: [
        { id: 1, vertices, indices, name: 'x\uD83D' },
        { id: 2, vertices, indices, name: '\uDE00y' },
      ],
    }
    const xml = to3dmodel(broken)
    const chunks = [...to3dmodelChunks(broken, { chunkSize: 1 })]
    assert.deepEqual(concat(chunks.map(chunk => encoder.encode(chunk))), encoder.encode(xml))
    assert.match(decoder.decode(encoder.encode(xml)), /name="x\uFFFD".*\n.*name="\uFFFDy"/s)
  })

  it('can be compressed chunk by chunk into a 3mf', () => {
    const parts = []
    const zip = new Zip((err, data) => {
      if (err) throw err
      parts.push(data)
    })
    const entry = new ZipDeflate('3D/3dmodel.model')
    entry.mtime = DATE
    zip.add(entry)
    for (const chunk of to3dmodelChunks(model, { chunkSize: 3 })) entry.push(encoder.encode(chunk))
    entry.push(new Uint8Array(0), true)
    zip.end()
    assert.equal(decoder.decode(unzipSync(concat(parts))['3D/3dmodel.model']), to3dmodel(model))
  })
})

describe('input formats', () => {
  const T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 2, 1, 1]
  const v = [0, 0, 0, 1.5, 0, 0, 0, 2.25, 0, 0, 0, -0.1]
  const i = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]
  const header = { creationDate: DATE, modificationDate: DATE }

  for (const [label, vertices, indices] of [
    ['plain arrays', v, i],
    ['Float64Array and Uint16Array', new Float64Array(v), new Uint16Array(i)],
    ['Float32Array and Int32Array', new Float32Array(v), new Int32Array(i)],
  ]) {
    it(`accepts ${label} like the XMLBuilder serializer`, () => {
      const model = {
        meshes: [{ id: 1, vertices, indices, name: 'm' }],
        components: [{ id: '2', name: 'c', children: [{ objectID: 1, transform: T }] }],
        items: [{ objectID: '2', transform: T.map(n => n.toFixed(3)) }],
        precision: 7,
        header,
      }
      assert.equal(to3dmodel(model), referenceTo3dmodel(model))
    })
  }

  it('keeps to3dmodelSimple and to3mfZipContentSimple output unchanged', () => {
    const meshes = [{ id: 1, vertices: new Float32Array(v), indices: new Uint32Array(i), transform: T }]
    const expected = referenceTo3dmodel({ meshes, items: [{ objectID: 1, transform: T }], header })
    assert.equal(to3dmodelSimple(meshes, header), expected)
    const thumbnail = new Uint8Array([137, 80, 78, 71])
    const files = to3mfZipContentSimple({ meshes, header }, thumbnail)
    assert.deepEqual(
      files.map(([name, , compress]) => [name, compress]),
      [
        ['[Content_Types].xml', true],
        ['Metadata/thumbnail.png', false],
        ['3D/3dmodel.model', true],
        ['_rels/.rels', true],
      ],
    )
    assert.equal(new TextDecoder().decode(files[2][1]), expected)
  })
})

describe('to3mfZipContent', () => {
  it('still contains the content types, relationships and model files', () => {
    const model = {
      meshes: [{ id: 1, ...tetrahedron() }],
      items: [{ objectID: 1 }],
      header: { creationDate: DATE, modificationDate: DATE },
    }
    const files = to3mfZipContent(model)
    assert.deepEqual(
      files.map(([name, , compress]) => [name, compress]),
      [
        ['[Content_Types].xml', true],
        ['3D/3dmodel.model', true],
        ['_rels/.rels', true],
      ],
    )
    assert.equal(new TextDecoder().decode(files[1][1]), referenceTo3dmodel(model))
    assert.match(new TextDecoder().decode(files[2][1]), /Target="3D\/3dmodel.model"/)
  })
})
