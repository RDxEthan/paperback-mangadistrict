// SPDX-FileCopyrightText: 2026 The Inkdex maintainers
//
// SPDX-License-Identifier: AGPL-3.0-or-later

import { ContentRating } from "@paperback/types";

import { basePbConfig } from "../generic/config";

let pbConfig = basePbConfig;

pbConfig.name = "MangaDistrict";
pbConfig.description =
  "Unofficial MangaDistrict compatibility fix maintained by RDxEthan, based on the original Inkdex extension.";
pbConfig.version = "1.0.1-rdx.1";
pbConfig.contentRating = ContentRating.ADULT;

pbConfig.developers = [
  ...pbConfig.developers,
  {
    name: "RDxEthan (Maintainer)",
    website: "https://rdxethan.github.io/paperback-mangadistrict/",
    github: "https://github.com/RDxEthan",
  },
];

export default pbConfig;
