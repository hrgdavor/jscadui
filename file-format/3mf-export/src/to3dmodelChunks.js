import { matrix2str } from './matrix2str.js'
import { toDate3mf } from './toDate3mf.js'

/** Same replacements as the default `entities` of fast-xml-parser's XMLBuilder */
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&apos;', '"': '&quot;' }
const SPECIAL_CHARS = /[&<>'"]/g

/** @param {string} str */
const escapeXml = str => str.replace(SPECIAL_CHARS, c => ENTITIES[/** @type {keyof ENTITIES} */ (c)])

/**
 * Attribute string with a leading space, or '' when the value is null or undefined.
 * @param {string} name
 * @param {unknown} value
 */
const attr = (name, value) => (value == null ? '' : ` ${name}="${escapeXml('' + value)}"`)

/**
 * @param {string} name
 * @param {unknown} value
 */
const metadata = (name, value) => {
  const text = escapeXml('' + value)
  return text === '' ? `  <metadata${attr('name', name)}/>\n` : `  <metadata${attr('name', name)}>${text}</metadata>\n`
}

/** Header fields written as metadata, in output order */
const HEADER_METADATA = /** @type {const} */ ([
  ['title', 'Title'],
  ['author', 'Designer'],
  ['description', 'Description'],
  ['copyright', 'Copyright'],
  ['license', 'LicenseTerms'],
  ['rating', 'Rating'],
  ['application', 'Application'],
])

/** @param {import('./pushHeader.js').Header} header */
const modelStart = header => {
  let out =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<model${attr('unit', header.unit ?? 'millimeter')} xml:lang="en-US"` +
    ' xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"' +
    ' xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">\n' +
    metadata('slic3rpe:Version3mf', '1')
  for (const [key, name] of HEADER_METADATA) {
    if (header[key] != null) out += metadata(name, header[key])
  }
  out += metadata('CreationDate', toDate3mf(header.creationDate ?? new Date()))
  out += metadata('ModificationDate', toDate3mf(header.modificationDate ?? new Date()))
  return out
}

/**
 * @param {string} tag
 * @param {import('../index.js').Child3MF} child
 */
const childElement = (tag, { objectID, transform }) => {
  const matrix = transform !== undefined ? matrix2str(transform) : undefined
  return `<${tag}${attr('objectid', objectID)}${attr('transform', matrix)}/>\n`
}

/**
 * @typedef To3dmodelChunksOptions
 * @prop {number} [chunkSize] - approximate size of each chunk in UTF-16 code units, default 65536.
 * A chunk is yielded once it reaches this size, so most chunks are slightly larger.
 */

/**
 * Generate the same XML as `to3dmodel`, a piece at a time.
 *
 * Meshes are read while the generator is iterated, so only about one chunk of XML exists at a time,
 * instead of the whole document. Pass each chunk to a streaming zip library (encode with `TextEncoder`)
 * to produce a 3mf without holding the uncompressed XML in memory.
 *
 * Do not modify the meshes until iteration is finished.
 *
 * @param {import('../index.js').To3MF} options
 * @param {To3dmodelChunksOptions} [chunkOptions]
 * @returns {Generator<string, void, undefined>}
 */
export function* to3dmodelChunks(
  { meshes = [], components = [], items = [], precision = 17, header },
  { chunkSize = 65536 } = {},
) {
  if (!(chunkSize >= 1)) throw new RangeError(`chunkSize must be at least 1, got ${chunkSize}`)

  // Lines are collected and joined per chunk, so each chunk is one flat string
  // and the many small strings that make up the lines can be freed right away.
  /** @type {string[]} */
  const lines = []
  let size = 0
  /** @param {string} str */
  const write = str => {
    lines.push(str)
    size += str.length
  }
  const flush = () => {
    const chunk = lines.join('')
    lines.length = 0
    size = 0
    return chunk
  }

  write(modelStart(header ?? {}))

  if (meshes.length + components.length === 0) {
    write('  <resources/>\n')
  } else {
    write('  <resources>\n')

    for (const { id, vertices, indices, name } of meshes) {
      write(`    <object${attr('id', id)} type="model"${attr('name', name)}>\n      <mesh>\n`)

      if (vertices.length === 0) {
        write('        <vertices/>\n')
      } else {
        write('        <vertices>\n')
        for (let i = 0; i < vertices.length; i += 3) {
          write(
            '          <vertex x="' +
              vertices[i].toPrecision(precision) +
              '" y="' +
              vertices[i + 1].toPrecision(precision) +
              '" z="' +
              vertices[i + 2].toPrecision(precision) +
              '"/>\n',
          )
          if (size >= chunkSize) yield flush()
        }
        write('        </vertices>\n')
      }

      if (indices.length === 0) {
        write('        <triangles/>\n')
      } else {
        write('        <triangles>\n')
        for (let i = 0; i < indices.length; i += 3) {
          write(
            '          <triangle v1="' + indices[i] + '" v2="' + indices[i + 1] + '" v3="' + indices[i + 2] + '"/>\n',
          )
          if (size >= chunkSize) yield flush()
        }
        write('        </triangles>\n')
      }

      write('      </mesh>\n    </object>\n')
    }

    for (const { id, children, name } of components) {
      write(`    <object${attr('id', id)} type="model"${attr('name', name)}>\n`)
      if (children.length === 0) {
        write('      <components/>\n')
      } else {
        write('      <components>\n')
        for (const child of children) {
          write('        ' + childElement('component', child))
          if (size >= chunkSize) yield flush()
        }
        write('      </components>\n')
      }
      write('    </object>\n')
    }

    write('  </resources>\n')
  }

  if (items.length === 0) {
    write('  <build/>\n')
  } else {
    write('  <build>\n')
    for (const item of items) {
      write('    ' + childElement('item', item))
      if (size >= chunkSize) yield flush()
    }
    write('  </build>\n')
  }

  write('</model>\n')
  yield flush()
}
