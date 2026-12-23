// Verified quantitative data for FlowSplat (DL3DV-Evaluation, QuerySplat interpolation split, 256x448).
// FlowSplat curve (16K-1M): budget_scaling/budget_data.csv (group=interp, cut=2v/4v/12v).
// Five baselines incl. ReSplat (init, view8): verification/recomputed.csv (protocol=qs_interp, matching paper Table 1).
window.FLOWSPLAT_RESULTS_DATA = {
  "views": {
    "2": {
      "views": 2,
      "label": "2 input views",
      "ours": [
        {
          "id": "ours_16384",
          "n": 16384,
          "nLabel": "16K",
          "inTrainingRange": false,
          "psnr": 21.153842,
          "ssim": 0.684254,
          "lpips": 0.316838
        },
        {
          "id": "ours_32768",
          "n": 32768,
          "nLabel": "33K",
          "inTrainingRange": true,
          "psnr": 21.717066,
          "ssim": 0.710252,
          "lpips": 0.279841
        },
        {
          "id": "ours_65536",
          "n": 65536,
          "nLabel": "66K",
          "inTrainingRange": true,
          "psnr": 22.089433,
          "ssim": 0.726864,
          "lpips": 0.256327
        },
        {
          "id": "ours_131072",
          "n": 131072,
          "nLabel": "131K",
          "inTrainingRange": true,
          "psnr": 22.307791,
          "ssim": 0.736899,
          "lpips": 0.242909
        },
        {
          "id": "ours_262144",
          "n": 262144,
          "nLabel": "262K",
          "inTrainingRange": true,
          "psnr": 22.409781,
          "ssim": 0.742657,
          "lpips": 0.236073
        },
        {
          "id": "ours_524288",
          "n": 524288,
          "nLabel": "524K",
          "inTrainingRange": false,
          "psnr": 22.438997,
          "ssim": 0.745304,
          "lpips": 0.233603
        },
        {
          "id": "ours_1048576",
          "n": 1048576,
          "nLabel": "1M",
          "inTrainingRange": false,
          "psnr": 22.392187,
          "ssim": 0.745703,
          "lpips": 0.234012
        }
      ],
      "baselines": [
        {
          "id": "depthsplat",
          "name": "DepthSplat",
          "tableName": "DepthSplat",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "Released DL3DV base checkpoint (randview2\u20136)",
          "shortNote": "Released checkpoint",
          "n": 229376,
          "nLabel": "229K",
          "psnr": 19.978518,
          "ssim": 0.665155,
          "lpips": 0.272324
        },
        {
          "id": "idesplat",
          "name": "IDESplat",
          "tableName": "IDESplat",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "Released DL3DV checkpoint (randview2\u20136)",
          "shortNote": "Released checkpoint",
          "n": 229376,
          "nLabel": "229K",
          "psnr": 20.247022,
          "ssim": 0.671181,
          "lpips": 0.276285
        },
        {
          "id": "resplat",
          "name": "ReSplat (init)",
          "tableName": "ReSplat (init, view8)",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "view8 checkpoint, initial feed-forward prediction (no iterative refinement)",
          "shortNote": "view8 init (no refinement)",
          "n": 14336,
          "nLabel": "14K",
          "psnr": 19.525534,
          "ssim": 0.640363,
          "lpips": 0.34307
        },
        {
          "id": "tokengs",
          "name": "TokenGS",
          "tableName": "TokenGS",
          "family": "query",
          "familyLabel": "Query-based",
          "checkpoint": "View-matched released DL3DV checkpoints (2v / 4v / 12v, fixed 262K queries)",
          "shortNote": "View-matched, fixed 262K queries",
          "n": 262144,
          "nLabel": "262K",
          "psnr": 19.781431,
          "ssim": 0.642842,
          "lpips": 0.404827
        },
        {
          "id": "locusgs",
          "name": "LocusGS",
          "tableName": "LocusGS",
          "family": "query",
          "familyLabel": "Query-based",
          "checkpoint": "Released DL3DV finetuned checkpoint (fixed 262K queries)",
          "shortNote": "Fixed 262K queries",
          "n": 262144,
          "nLabel": "262K",
          "psnr": 20.35819,
          "ssim": 0.670557,
          "lpips": 0.368092
        }
      ]
    },
    "4": {
      "views": 4,
      "label": "4 input views",
      "ours": [
        {
          "id": "ours_16384",
          "n": 16384,
          "nLabel": "16K",
          "inTrainingRange": false,
          "psnr": 23.517976,
          "ssim": 0.754606,
          "lpips": 0.26269
        },
        {
          "id": "ours_32768",
          "n": 32768,
          "nLabel": "33K",
          "inTrainingRange": true,
          "psnr": 24.585654,
          "ssim": 0.790216,
          "lpips": 0.217584
        },
        {
          "id": "ours_65536",
          "n": 65536,
          "nLabel": "66K",
          "inTrainingRange": true,
          "psnr": 25.381592,
          "ssim": 0.814261,
          "lpips": 0.187457
        },
        {
          "id": "ours_131072",
          "n": 131072,
          "nLabel": "131K",
          "inTrainingRange": true,
          "psnr": 25.93721,
          "ssim": 0.830035,
          "lpips": 0.168517
        },
        {
          "id": "ours_262144",
          "n": 262144,
          "nLabel": "262K",
          "inTrainingRange": true,
          "psnr": 26.305978,
          "ssim": 0.840477,
          "lpips": 0.156948
        },
        {
          "id": "ours_524288",
          "n": 524288,
          "nLabel": "524K",
          "inTrainingRange": false,
          "psnr": 26.525995,
          "ssim": 0.847029,
          "lpips": 0.150085
        },
        {
          "id": "ours_1048576",
          "n": 1048576,
          "nLabel": "1M",
          "inTrainingRange": false,
          "psnr": 26.632626,
          "ssim": 0.850741,
          "lpips": 0.146359
        }
      ],
      "baselines": [
        {
          "id": "depthsplat",
          "name": "DepthSplat",
          "tableName": "DepthSplat",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "Released DL3DV base checkpoint (randview2\u20136)",
          "shortNote": "Released checkpoint",
          "n": 458752,
          "nLabel": "459K",
          "psnr": 22.52044,
          "ssim": 0.762688,
          "lpips": 0.194068
        },
        {
          "id": "idesplat",
          "name": "IDESplat",
          "tableName": "IDESplat",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "Released DL3DV checkpoint (randview2\u20136)",
          "shortNote": "Released checkpoint",
          "n": 458752,
          "nLabel": "459K",
          "psnr": 23.022664,
          "ssim": 0.773236,
          "lpips": 0.195169
        },
        {
          "id": "resplat",
          "name": "ReSplat (init)",
          "tableName": "ReSplat (init, view8)",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "view8 checkpoint, initial feed-forward prediction (no iterative refinement)",
          "shortNote": "view8 init (no refinement)",
          "n": 28672,
          "nLabel": "29K",
          "psnr": 23.018027,
          "ssim": 0.7663,
          "lpips": 0.228218
        },
        {
          "id": "tokengs",
          "name": "TokenGS",
          "tableName": "TokenGS",
          "family": "query",
          "familyLabel": "Query-based",
          "checkpoint": "View-matched released DL3DV checkpoints (2v / 4v / 12v, fixed 262K queries)",
          "shortNote": "View-matched, fixed 262K queries",
          "n": 262144,
          "nLabel": "262K",
          "psnr": 22.392739,
          "ssim": 0.723772,
          "lpips": 0.333538
        },
        {
          "id": "locusgs",
          "name": "LocusGS",
          "tableName": "LocusGS",
          "family": "query",
          "familyLabel": "Query-based",
          "checkpoint": "Released DL3DV finetuned checkpoint (fixed 262K queries)",
          "shortNote": "Fixed 262K queries",
          "n": 262144,
          "nLabel": "262K",
          "psnr": 23.64506,
          "ssim": 0.774195,
          "lpips": 0.27754
        }
      ]
    },
    "12": {
      "views": 12,
      "label": "12 input views",
      "ours": [
        {
          "id": "ours_16384",
          "n": 16384,
          "nLabel": "16K",
          "inTrainingRange": false,
          "psnr": 22.762581,
          "ssim": 0.721064,
          "lpips": 0.303367
        },
        {
          "id": "ours_32768",
          "n": 32768,
          "nLabel": "33K",
          "inTrainingRange": true,
          "psnr": 23.949773,
          "ssim": 0.76577,
          "lpips": 0.25176
        },
        {
          "id": "ours_65536",
          "n": 65536,
          "nLabel": "66K",
          "inTrainingRange": true,
          "psnr": 24.947503,
          "ssim": 0.800523,
          "lpips": 0.211706
        },
        {
          "id": "ours_131072",
          "n": 131072,
          "nLabel": "131K",
          "inTrainingRange": true,
          "psnr": 25.749261,
          "ssim": 0.82653,
          "lpips": 0.182527
        },
        {
          "id": "ours_262144",
          "n": 262144,
          "nLabel": "262K",
          "inTrainingRange": true,
          "psnr": 26.358105,
          "ssim": 0.845569,
          "lpips": 0.162082
        },
        {
          "id": "ours_524288",
          "n": 524288,
          "nLabel": "524K",
          "inTrainingRange": false,
          "psnr": 26.79745,
          "ssim": 0.859278,
          "lpips": 0.147846
        },
        {
          "id": "ours_1048576",
          "n": 1048576,
          "nLabel": "1M",
          "inTrainingRange": false,
          "psnr": 27.096041,
          "ssim": 0.86888,
          "lpips": 0.1382
        }
      ],
      "baselines": [
        {
          "id": "depthsplat",
          "name": "DepthSplat",
          "tableName": "DepthSplat",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "Released DL3DV base checkpoint (randview2\u20136)",
          "shortNote": "Released checkpoint",
          "n": 1376256,
          "nLabel": "1.38M",
          "psnr": 21.565111,
          "ssim": 0.757101,
          "lpips": 0.207751
        },
        {
          "id": "idesplat",
          "name": "IDESplat",
          "tableName": "IDESplat",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "Released DL3DV checkpoint (randview2\u20136)",
          "shortNote": "Released checkpoint",
          "n": 1376256,
          "nLabel": "1.38M",
          "psnr": 21.186129,
          "ssim": 0.743638,
          "lpips": 0.233634
        },
        {
          "id": "resplat",
          "name": "ReSplat (init)",
          "tableName": "ReSplat (init, view8)",
          "family": "pixel",
          "familyLabel": "Pixel-aligned",
          "checkpoint": "view8 checkpoint, initial feed-forward prediction (no iterative refinement)",
          "shortNote": "view8 init (no refinement)",
          "n": 86016,
          "nLabel": "86K",
          "psnr": 24.205752,
          "ssim": 0.809431,
          "lpips": 0.190509
        },
        {
          "id": "tokengs",
          "name": "TokenGS",
          "tableName": "TokenGS",
          "family": "query",
          "familyLabel": "Query-based",
          "checkpoint": "View-matched released DL3DV checkpoints (2v / 4v / 12v, fixed 262K queries)",
          "shortNote": "View-matched, fixed 262K queries",
          "n": 262144,
          "nLabel": "262K",
          "psnr": 21.046633,
          "ssim": 0.660909,
          "lpips": 0.398506
        },
        {
          "id": "locusgs",
          "name": "LocusGS",
          "tableName": "LocusGS",
          "family": "query",
          "familyLabel": "Query-based",
          "checkpoint": "Released DL3DV finetuned checkpoint (fixed 262K queries)",
          "shortNote": "Fixed 262K queries",
          "n": 262144,
          "nLabel": "262K",
          "psnr": 22.478499,
          "ssim": 0.726085,
          "lpips": 0.332597
        }
      ]
    }
  }
};
