const base = require("../package.json").build;
const { electronDist, ...rest } = base;

module.exports = {
  ...rest,
  extraResources: [
    {
      from: "backend/target/x86_64-pc-windows-gnu/release",
      to: ".",
      filter: ["kennedy-hx900.exe"]
    },
    ...base.extraResources.filter(r => !String(r.from).startsWith("backend/"))
  ]
};
