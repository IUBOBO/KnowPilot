import {Type,type Static} from 'typebox';
export const ChunkConfigSchema=Type.Object({
  cjkMaxChars:Type.Integer({minimum:200,maximum:2000}),latinMaxChars:Type.Integer({minimum:400,maximum:4000}),
  minChars:Type.Integer({minimum:0,maximum:200}),tableMaxChars:Type.Integer({minimum:500,maximum:8000}),
},{additionalProperties:false});
export type ChunkConfig=Static<typeof ChunkConfigSchema>;
export const DEFAULT_CHUNK_CONFIG:ChunkConfig={cjkMaxChars:600,latinMaxChars:1200,minChars:80,tableMaxChars:2000};
