/* An error the person can act on; server.js sends it as { error } with this status. */
"use strict";
class Refused extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
module.exports = { Refused };
