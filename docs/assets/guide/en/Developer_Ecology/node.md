# Node Server Rendering

VTable provides Node server rendering capabilities. You can use VTable to generate chart images in the Node environment. The following will introduce how to use [node-canvas](https://github.com/Automattic/node-canvas) to achieve server-side rendering of charts.

## How to use

VTable's Node server rendering capabilities are provided by the underlying rendering engine [VRender](https://github.com/VisActor/VRender). The usage is very simple, and the following is a simple example to illustrate:

```ts
const fs = require('fs');

const VTable = require('@visactor/vtable');
const canvas = require('canvas');
const {Resvg} = require('@resvg/resvg-js');

const generatePersons = (count) => {
  return Array.from(new Array(count)).map((_, i) => ({
    id: i + 1,
    email1: `${i + 1}@xxx.com`,
    name: `John${i + 1}`,
    lastName: 'Smith',
    date1: '2022,9,1',
    tel: '000-0000-0000',
    sex: i % 2 === 0 ? 'boy' : 'girl',
    work: i % 2 === 0 ? 'back-end engineer' : 'front-end engineer',
    city: 'new york'
  }));
};

const records = generatePersons(20);
const columns: VTable.ColumnsDefine = [
  {
    field: 'id',
    title: 'ID ff',
    width: '1%',
    minWidth: 200,
    sort: true
  },
  {
    field: 'email1',
    title: 'email',
    width: 200,
    sort: true
  },
  {
    title: 'full name',
    columns: [
      {
        field: 'name',
        title: 'First Name',
        width: 200
      },
      {
        field: 'name',
        title: 'Last Name',
        width: 200
      }
    ]
  },
  {
    field: 'date1',
    title: 'birthday',
    width: 200
  },
  {
    field: 'sex',
    title: 'sex',
    width: 100
  },
  {
    field: 'tel',
    title: 'telephone',
    width: 150
  },
  {
    field: 'work',
    title: 'job',
    width: 200
  },
  {
    field: 'city',
    title: 'city',
    width: 150
  }
];
const option: VTable.ListTableConstructorOptions = {
  records,
  columns,

  // Declare the rendering environment to be used and the corresponding rendering environment parameters
  pixelRatio: 2, // dpr
  mode: 'node',
  modeParams: {
    createCanvas: canvas.createCanvas,
    createImageData: canvas.createImageData,
    loadImage: canvas.loadImage,
    Resvg: Resvg // for svg
  },
  canvasWidth: 1000,
  canvasHeight: 700
};
const tableInstance = new VTable.ListTable(option);
try {
  fs.writeFileSync('./list-table.png', tableInstance.getImageBuffer());
} finally {
  tableInstance.release();
}
```

Among them:
* `pixelRatio` is the dpr of the output image, the default is 1
* `mode` is the rendering environment, which needs to be set to `node`
* `modeParams` is the parameters of the rendering environment:
  * `createCanvas` is the method for creating canvas
  * `createImageData` is the method for creating imageData
  * `loadImage` is the method for loading images
  * `Resvg` is the tool for svg rendering

## Image cells in Node.js

With VRender 1.1.19, remote images and local file paths are disabled by default in Node.js. You can use valid Base64 PNG and JPEG data URLs. For remote images, install the matching `@visactor/vrender-kits` package (1.1.19 in this example) on the server. Keep trusted hosts in server configuration and never derive them from table records.

**Wait for images to download and decode before exporting.** The text-only example above can export immediately. `getImageBuffer()` is synchronous and does not wait for images. If a cell contains a URL, an immediate export can omit the image even when `modeParams.remoteImages` allows the host.

This standalone example uses VRender to validate and download the image, then passes the decoded image object to the table. Replace the example host and URL with your trusted image location. For multiple images, finish loading all of them before creating the table. If downloading or decoding fails, the example reports the error and stops before writing the PNG.

```js
const fs = require('node:fs');
const canvas = require('canvas');
const { ListTable } = require('@visactor/vtable');
const { createHttpsImageSource } = require('@visactor/vrender-kits/node/image-source');

const source = createHttpsImageSource({ hosts: ['images.example.com'] });

// Decode verified bytes before the first render.
async function exportAvatar(url) {
  const bytes = await source.read(url, AbortSignal.timeout(5000));
  const avatar = await canvas.loadImage(bytes);
  const table = new ListTable({
    mode: 'node',
    modeParams: { ...canvas },
    columns: [{ field: 'avatar', cellType: 'image', width: 100 }],
    records: [{ avatar }],
    showHeader: false,
    canvasWidth: 120,
    canvasHeight: 100
  });

  try {
    fs.writeFileSync('./avatar.png', table.getImageBuffer());
  } finally {
    table.release();
  }
}

exportAvatar('https://images.example.com/avatar.png').catch(error => {
  console.error(error);
  process.exitCode = 1;
});
```

To display URL cells asynchronously, set `option.modeParams.remoteImages` to the same `source` before creating the table. This setting controls access only. The source accepts HTTPS on port 443 for the listed hosts and rejects redirects. PNG and JPEG downloads are limited to 5 MiB and 5 seconds. Never pass a cell URL directly to `canvas.loadImage`.
