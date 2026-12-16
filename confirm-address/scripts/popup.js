var prefs = null;
var countdown_running = false;
var answered = false;

// The compose tab this check belongs to. In the separate check window
// (newer Thunderbird) it comes from the window address; in the toolbar
// popup it is the active tab of the compose window.
const fallbackTabId = new URLSearchParams(window.location.search).get("tabId");
async function getComposeTabId() {
    if (fallbackTabId) {
        return Number(fallbackTabId);
    }
    let tabs = await browser.tabs.query({
        active: true,
        currentWindow: true
    });
    return tabs[0].id;
}

// Use the same compose tab for the request and the final decision.
const composeTabId = getComposeTabId();

function init() {
    document.caPopup.batchCheck_yourDomains.addEventListener("change", (event) => {
        var state = document.caPopup.batchCheck_yourDomains.checked;
        batchCheck("yourDomainAddresses", state);
        checkAllChecked();
    });
    document.caPopup.batchCheck_otherDomains.addEventListener("change", (event) => {
        var state = document.caPopup.batchCheck_otherDomains.checked;
        batchCheck("otherDomainAddresses", state);
        checkAllChecked();
    });
    document.caPopup.batchCheck_Attachments.addEventListener("change", (event) => {
        var state = document.caPopup.batchCheck_Attachments.checked;
        batchCheck("Attachments", state);
        checkAllChecked();
    });
    document.caPopup.check_firstLinesOfBody.addEventListener("change", (event) => {
        checkAllChecked();
    });
    document.caPopup.btn_send.addEventListener("click", (event) => {
        if (countdown_running) {
            sendResult(true);
        } else {
            confirmOK();
        }
    });
    document.caPopup.btn_cancel.addEventListener("click", (event) => {
        countdown_running = false;
        sendResult(false);
    });
    translate();
    requestRecipients();
}

function batchCheck(targetId, val) {
    targetDiv = document.getElementById(targetId);
    var inputs = targetDiv.getElementsByTagName("input");
    var count = inputs.length;
    for (var i = 0; i < count; i++) {
        inputs[i].checked = val;
    }
}

function checkAllChecked() {
    //console.log("checkAllChecked() fired.");
    var internalConfirmed = true;
    var externalConfirmed = true;
    var mailHeadConfirmed = true;
    var attachmentsConfirmed = true;

    //Confirm my domain check states
    var yourdomains = document.getElementById("yourDomainAddresses"),
        yd_checkboxes = yourdomains.getElementsByTagName("input");
        if (0 < yd_checkboxes.length) {
            for (var i = 0, ylen = yd_checkboxes.length; i < ylen; i++) {
                if (!yd_checkboxes[i].checked) {
                    internalConfirmed = false;
                }
            }
            //When my domain checkboxes all checked, "all select" checkbox state turns on.
            document.caPopup.batchCheck_yourDomains.checked = internalConfirmed;
        }
    
    //Confirm other domain check states
    var otherdomains = document.getElementById("otherDomainAddresses"),
        od_checkboxes = otherdomains.getElementsByTagName("input");
    if (0 < od_checkboxes.length) {
        for (var j = 0, len = od_checkboxes.length; j < len; j++) {
            if (!od_checkboxes[j].checked) {
                externalConfirmed = false;
            }
        }
        document.caPopup.batchCheck_otherDomains.checked = externalConfirmed;
    }
    
    //Confirm first mail body states
    mailHeadConfirmed = document.caPopup.check_firstLinesOfBody.checked;

    //Confirm Attachments
    var attachments = document.getElementById("Attachments"),
        att_checkboxes = attachments.getElementsByTagName("input");
    if(0 < att_checkboxes.length){
        for (var k = 0, len=att_checkboxes.length; k<len; k++){
            if(!att_checkboxes[k].checked){
                attachmentsConfirmed = false;
            }
        }
        document.caPopup.batchCheck_Attachments.checked = attachmentsConfirmed;
    }

    //Switch disable state to Send button
    var okBtn = document.caPopup.btn_send;
    okBtn.disabled = !(internalConfirmed && externalConfirmed && mailHeadConfirmed && attachmentsConfirmed);
}

async function requestRecipients() {
    const tabId = await composeTabId;
    try {
        const data = await browser.runtime.sendMessage({
            message: "GET_RECIPIENTS",
            tabId
        });
        if (!answered) {
            showRecipients(data);
        }
    } catch (error) {
        // Do not leave the compose window locked if the check cannot load.
        console.error("Confirm-Address: could not load the recipient check", error);
        await sendResult(false);
    }
}

function confirmOK() {
    //console.log("confirmOK() fired.");
    //console.dir(prefs);
    var isCountdown = prefs["CA_IS_COUNT_DOWN"];
    //console.log("isCountdown: " + isCountdown);
    if (isCountdown) {
        var countDownTime = prefs["CA_COUNT_DOWN_TIME"];

        var limit = countDownTime;
        var label = document.getElementById("counter");
        document.getElementById("countdownArea").style = "display:block";
        countdown_running = true;
        label.textContent = limit;
        setInterval(function () {
            limit--;
            if (limit < 0) {
                sendResult(true);
            } else {
                label.textContent = limit;
            }
        }, 1000);
    } else {
        sendResult(true);
    }
}

async function sendResult(confirmed, closing = false) {
    if (answered) {
        return;
    }
    answered = true;
    const tabId = await composeTabId;
    await browser.runtime.sendMessage({
        message: "USER_CHECKED",
        tabId: tabId,
        confirmed: confirmed
    });

    if (closing) {
        return;
    }
    if (fallbackTabId) {
        // Thunderbird 128 can ignore window.close() in a separate popup.
        const popup = await browser.windows.getCurrent();
        await browser.windows.remove(popup.id);
    } else {
        window.close();
    }
}

function showRecipients(data) {
    const { recipients, mailbody, attachments } = data;
    prefs = data.prefs;

    var domainList = getDomainList(prefs["CA_DOMAIN_LIST"]);

    var internalList = [];
    var externalList = [];
    judge(recipients, domainList, internalList, externalList);

    var isNotDisplay = prefs["CA_IS_NOT_DISPLAY"];
    if (isNotDisplay && externalList.length == 0 && internalList.length > 0) {
        document.caPopup.btn_send.disabled = false;
        confirmOK();
    } else {
        document.getElementById("DialogMessage").style = "display:block;";
        document.getElementById("yourDomains").style = "display:block;";
        document.getElementById("otherDomains").style = "display:block;";
        var pushArgs = {
            targetId: "yourDomainAddresses",
            listType: "Addresses",
            pushingList: internalList
        };
        pushToList(pushArgs);

        pushArgs = {
            targetId: "otherDomainAddresses",
            listType: "Addresses",
            pushingList: externalList
        };
        pushToList(pushArgs);

        // Show how many addresses each box holds, and make the
        // external box stand out whenever it is not empty.
        setCount("yourDomainCount", internalList.length);
        setCount("otherDomainCount", externalList.length);
        document.getElementById("otherDomains").classList.toggle("ca-external", externalList.length > 0);

        var isShowBody = prefs["CA_SHOW_BODY"];
        if(isShowBody){
            document.getElementById("firstLinesofBody").style = "display:block;";
            var bodyBox = document.getElementById("mailBody");
            bodyBox.textContent = "";
            for (let line of (Array.isArray(mailbody) ? mailbody : [])) {
                bodyBox.append(line);
                bodyBox.append(document.createElement("br"));
            }
        } else {
            document.caPopup.check_firstLinesOfBody.checked = true;
        }

        if(attachments.length >= 1){
            document.getElementById("confirmAttachments").style = "display:block;";
            pushArgs = {
                targetId: "Attachments",
                listType: "Attachments",
                pushingList: attachments
            };
            pushToList(pushArgs);
        }
    }

    // Change batch check checkboxes state
    document.caPopup.batchCheck_yourDomains.disabled = !prefs["CA_IS_BATCH_CHECK_MYDOMAIN"];
    document.caPopup.batchCheck_otherDomains.disabled = !prefs["CA_IS_BATCH_CHECK_OTHERDOMAIN"];
    document.caPopup.batchCheck_Attachments.disabled = !prefs["CA_IS_BATCH_CHECK_ATTACHMENT"];
}

// The stored own domains as a clean list (see domains.js). Empty entries
// are dropped, because an empty entry used to match every address.
function getDomainList(domains) {
    return caOwnDomainList(domains);
}

function judge(addressArray, domainList, yourDomainAddress, otherDomainAddress) {
    //if domainList is empty, all addresses are external.
    if (domainList.length == 0) {
        for (var i = 0; i < addressArray.length; i++) {
            otherDomainAddress.push(addressArray[i]);
        }
        return;
    }

    // Compare the domain of the real address (not the display name) with
    // the own domains. A whole-domain match or a subdomain counts as own:
    // with "example.com", user@mail.example.com is own, but
    // user@notexample.com and user@example.com.evil.net are external.
    for (var i = 0; i < addressArray.length; i++) {
        var target = addressArray[i];
        var address = target.address;
        if (address.length == 0) {
            continue;
        }
        if (caIsOwnDomain(caAddressDomain(address), domainList)) {
            yourDomainAddress.push(target);
        } else {
            otherDomainAddress.push(target);
        }
    }
}

function setCount(id, count) {
    document.getElementById(id).textContent = " (" + count + ")";
}

// One address line: "To: Name <user@" + bold domain + ">". Built from text
// nodes only, so nothing in an address can change the check window.
function appendAddress(label, type, address) {
    var parts = caSplitAddress(address);
    label.appendChild(document.createTextNode(type + parts[0]));
    if (parts[1].length > 0) {
        var domain = document.createElement("strong");
        domain.className = "ca-domain";
        domain.textContent = parts[1];
        label.appendChild(domain);
    }
    if (parts[2].length > 0) {
        label.appendChild(document.createTextNode(parts[2]));
    }
}

function pushToList(args) {
    /*
    args:
    {
        targetId: "divfoo",
        listType: "Addresses" or "Attachments",
        pushingList: []
    }
    */
   //console.dir(args);
   var targetDiv = document.getElementById(args.targetId);
   var pushTxtNode;

   for (var i = 0; i < args.pushingList.length; i++) {
       var chkbox = document.createElement("input");
       chkbox.setAttribute("type", "checkbox");
       chkbox.setAttribute("id", Math.random());
       chkbox.addEventListener("change", (event) => {
           checkAllChecked();
       });
       var label = document.createElement("label");
       label.appendChild(chkbox);
       switch(args.listType){
           case "Addresses":
               appendAddress(label, args.pushingList[i].type, args.pushingList[i].address);
               break;
           case "Attachments":
               pushTxtNode = args.pushingList[i].name;
               label.appendChild(document.createTextNode(pushTxtNode));
               break;
       }
       targetDiv.appendChild(label);
       targetDiv.appendChild(document.createElement("br"));
   }
}

init();

// Closing either kind of popup without choosing counts as Cancel.
// windows.onRemoved alone is not reliable for extension popup windows.
window.addEventListener("pagehide", () => {
    if (!answered) {
        sendResult(false, true);
    }
});
