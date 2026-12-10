/* global ChromeUtils, Ci, Cc, Services */
"use strict";

var { ExtensionCommon } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionCommon.sys.mjs"
);
var { getMessageManagerGroup, getTriggeringPrincipalForTabCreate } = ChromeUtils.importESModule(
  "resource:///modules/ExtensionUtilities.sys.mjs"
);

const EXTENSION_POPUP_URL = "chrome://messenger/content/extensionPopup.xhtml";
const POPUP_WINDOW_FLAG = "web-extension-popup-window";

// Opens a popup the way Thunderbird's windows.create does (ext-windows.js),
// plus "alwaysontop": Gecko then puts the window on macOS's floating level,
// above other apps' windows even while Thunderbird is in the background.
// windows.create can't do this, and Gecko can't change it after opening.
function openAlwaysOnTopPopup(context, url, width, height) {
  const userContextId = Services.scriptSecurityManager.DEFAULT_USER_CONTEXT_ID;
  const actionData = {
    action: "open",
    linkHandler: getMessageManagerGroup(),
    triggeringPrincipal: getTriggeringPrincipalForTabCreate(url, context, userContextId),
    tabs: [{ tabType: "contentTab", tabParams: { url, userContextId } }],
  };
  actionData.wrappedJSObject = actionData;

  const extraOptions = Cc["@mozilla.org/hash-property-bag;1"].createInstance(
    Ci.nsIWritablePropertyBag2
  );
  extraOptions.setPropertyAsBool(POPUP_WINDOW_FLAG, true);

  const windowArguments = Cc["@mozilla.org/array;1"].createInstance(Ci.nsIMutableArray);
  windowArguments.appendElement(null);
  windowArguments.appendElement(extraOptions);
  windowArguments.appendElement(actionData);

  const features = [
    "chrome",
    "dialog=no",
    "resizable",
    "minimizable",
    "titlebar",
    "close",
    "alwaysontop",
    "centerscreen",
    `outerWidth=${width}`,
    `outerHeight=${height}`,
  ];
  Services.ww.openWindow(null, EXTENSION_POPUP_URL, "_blank", features.join(","), windowArguments);
}

this.alertWindow = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    return {
      alertWindow: {
        async open(path, width, height) {
          // Resolving against the add-on's own base keeps this to its own pages.
          const url = context.extension.baseURI.resolve(path);
          openAlwaysOnTopPopup(context, url, width, height);
        },

        async requestAttention() {
          Services.wm.getMostRecentWindow(null)?.getAttention();
        },
      },
    };
  }
};
