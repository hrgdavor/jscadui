


## unreleased

 - all objects are written in a single `<resources>` element, and a model without objects gets an empty one. The 3MF schema requires exactly one; lib3mf rejected files with more
 - an attribute with the value `"true"`, e.g. an object named `true`, is written as `name="true"` instead of a bare `name`, which is not valid XML
 - header fields that are `null` are skipped like `undefined` ones, instead of being written as an invalid `<#text/>` element
 - `to3dmodelChunks(options, { chunkSize })` generates the model XML incrementally, so large models can be compressed without holding the whole XML in memory. `to3dmodel` uses it and returns the same XML as before

## 0.5.0

 - `_rels/.rels` content is no longer a static file from this import: `fileForRelThumbnail`, use `FileForRelThumbnail` class to generate it

