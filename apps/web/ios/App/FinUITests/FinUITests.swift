import XCTest

final class FinUITests: XCTestCase {
    @MainActor
    func testOfflineWorkspace() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let sample = app.buttons["Explore sample data"]
        XCTAssertTrue(sample.waitForExistence(timeout: 15))
        sample.tap()
        XCTAssertTrue(app.staticTexts["Net cash flow"].firstMatch.waitForExistence(timeout: 35))
        XCTAssertTrue(app.links["Accounts"].firstMatch.waitForExistence(timeout: 8))
        app.links["Accounts"].firstMatch.tap()
        XCTAssertTrue(app.links["Add or import"].firstMatch.waitForExistence(timeout: 12))
        let more = app.descendants(matching: .any)["Open navigation"].firstMatch
        XCTAssertTrue(more.waitForExistence(timeout: 8), app.debugDescription)
        more.tap()
        let investments = app.links["Investments"].firstMatch
        XCTAssertTrue(investments.waitForExistence(timeout: 8))
        investments.tap()
        XCTAssertTrue(app.staticTexts["Investments"].firstMatch.waitForExistence(timeout: 12))
    }

    #if targetEnvironment(simulator)
    @MainActor
    func testAskFinOnDevice() throws {
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw XCTSkip("Use an isolated Fin QA simulator.")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let sample = app.buttons["Explore sample data"]
        XCTAssertTrue(sample.waitForExistence(timeout: 15))
        sample.tap()
        let ask = app.links["Ask Fin"].firstMatch
        XCTAssertTrue(ask.waitForExistence(timeout: 35))
        ask.tap()
        let fallback = app.buttons["What did I spend on groceries this month?"].firstMatch
        XCTAssertTrue(fallback.waitForExistence(timeout: 8), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Built-in answers"].firstMatch.exists)
        let start = XCTAttachment(screenshot: app.screenshot())
        start.name = "Ask"
        start.lifetime = .keepAlways
        add(start)
        fallback.tap()
        let reply = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "groceries spending")).firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 12), app.debugDescription)
        let send = app.buttons["Send question"].firstMatch
        XCTAssertTrue(send.exists)
        XCTAssertLessThanOrEqual(send.frame.maxY, app.links["Accounts"].firstMatch.frame.minY)
        let end = XCTAttachment(screenshot: app.screenshot())
        end.name = "Answer"
        end.lifetime = .keepAlways
        add(end)
    }

    // Only the built-in sample is opened. Keep real profiles out of screenshots.
    @MainActor
    func testDailyPhoneFlow() throws {
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw XCTSkip("Use an isolated Fin QA simulator.")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        func capture(_ name: String) {
            let image = XCTAttachment(screenshot: app.screenshot())
            image.name = name
            image.lifetime = .keepAlways
            add(image)
        }
        app.launch()
        let sample = app.buttons["Explore sample data"]
        XCTAssertTrue(sample.waitForExistence(timeout: 15))
        sample.tap()
        XCTAssertTrue(app.staticTexts["Net cash flow"].firstMatch.waitForExistence(timeout: 35))
        capture("Home")
        app.links["Accounts"].firstMatch.tap()
        XCTAssertTrue(app.links["Add or import"].firstMatch.waitForExistence(timeout: 12))
        capture("Accounts")
        app.links["Activity"].firstMatch.tap()
        // WebKit exposes buttons with aria-haspopup or aria-pressed as distinct AX roles.
        let elements = app.descendants(matching: .any)
        let search = app.searchFields["Search transactions"].firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 8))
        let charge = elements.matching(NSPredicate(format: "label CONTAINS[c] %@", "Equinox")).firstMatch
        if !charge.waitForExistence(timeout: 2) {
            search.tap()
            search.typeText("Equinox\n")
        }
        XCTAssertTrue(charge.waitForExistence(timeout: 8))
        capture("Activity")
        charge.tap()
        let category = elements.matching(NSPredicate(format: "label BEGINSWITH[c] %@", "Category")).firstMatch
        XCTAssertTrue(category.waitForExistence(timeout: 8))
        capture("Edit")
        category.tap()
        let entertainment = elements["Entertainment"].firstMatch
        XCTAssertTrue(entertainment.waitForExistence(timeout: 8))
        entertainment.tap()
        let save = app.buttons["Save changes"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 8))
        save.tap()
        XCTAssertTrue(elements.matching(NSPredicate(format: "label CONTAINS[c] %@ AND label CONTAINS[c] %@",
                                                    "Equinox", "Entertainment")).firstMatch.waitForExistence(timeout: 8))
        app.links["Cash flow"].firstMatch.tap()
        XCTAssertTrue(elements["By category"].firstMatch.waitForExistence(timeout: 8))
        capture("Cash flow")
    }

    @MainActor
    private func unlockTestLedger(_ app: XCUIApplication) throws {
        let unlock = app.buttons["Unlock Fin"]
        XCTAssertTrue(unlock.waitForExistence(timeout: 25))
        unlock.tap()
        try enterPasscode(app)
    }

    @MainActor
    private func enterPasscode(_ app: XCUIApplication) throws {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let auth = XCUIApplication(bundleIdentifier: "com.apple.CoreAuthUI")
        let field = [springboard, auth, app].map { $0.secureTextFields.firstMatch }
            .first { $0.waitForExistence(timeout: 4) }
        guard let field else {
            XCTFail("Expected a simulator passcode field. " + springboard.debugDescription + auth.debugDescription + app.debugDescription)
            return
        }
        field.tap()
        field.typeText("finfixture\n")
        let status = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Fin couldn’t open")).firstMatch
        if status.waitForExistence(timeout: 3) { XCTFail(status.label); return }
        XCTAssertTrue(app.links["Accounts"].firstMatch.waitForExistence(timeout: 25), app.debugDescription)
    }

    @MainActor
    private func addAccount(_ app: XCUIApplication, _ title: String, _ amount: String) {
        let add = app.links["Add or import"].firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: 12), app.debugDescription)
        add.tap()
        let create = app.buttons["Add account"].firstMatch
        XCTAssertTrue(create.waitForExistence(timeout: 10), app.debugDescription)
        create.tap()
        let institution = app.textFields.element(boundBy: 0)
        XCTAssertTrue(institution.waitForExistence(timeout: 8), app.debugDescription)
        institution.tap()
        institution.typeText("Test Bank")
        let name = app.textFields.element(boundBy: 1)
        name.tap()
        name.typeText(title)
        let balance = app.textFields.element(boundBy: 2)
        balance.tap()
        balance.typeText(amount)
        let save = app.buttons["Save account"]
        XCTAssertTrue(save.waitForExistence(timeout: 5), app.debugDescription)
        save.tap()
        XCTAssertTrue(app.staticTexts["Account added"].firstMatch.waitForExistence(timeout: 12), app.debugDescription)
    }

    #if FIN_LOGIN_SMOKE && !FIN_LOGIN_FIXTURES
    // Opt-in live provider check. Stop at Google's own screen, before any
    // credentials are entered or an account can be created.
    @MainActor
    func testGoogleSignInSheet() throws {
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw XCTSkip("Run only on an isolated QA simulator.")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let google = app.buttons["Continue with Google"]
        XCTAssertTrue(google.waitForExistence(timeout: 15))
        google.tap()
        let email = app.descendants(matching: .any).matching(NSPredicate(
            format: "label BEGINSWITH[c] 'Email or phone' OR label CONTAINS[c] 'Choose an account' OR label CONTAINS[c] 'Use your Google Account'"
        )).firstMatch
        XCTAssertTrue(email.waitForExistence(timeout: 22), "The Google sign-in form did not appear.")
    }
    #endif

    #if FIN_LOGIN_FIXTURES && DEBUG
    // Captures only sample data and a new, isolated test identity.
    @MainActor
    func testPhoneInterface() throws {
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw XCTSkip("Use a disposable Fin QA simulator.")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["FIN_FIXTURE_IDS"] = UUID().uuidString
        app.launch()
        func capture(_ name: String) {
            let image = XCTAttachment(screenshot: app.screenshot())
            image.name = name
            image.lifetime = .keepAlways
            add(image)
        }
        let change = app.buttons["Sign out to switch accounts"]
        let google = app.buttons["Continue with Google"]
        if change.waitForExistence(timeout: 2) { change.tap() }
        XCTAssertTrue(google.waitForExistence(timeout: 15))
        capture("SignIn")
        app.buttons["Explore sample data"].tap()
        let summary = app.staticTexts["Net cash flow"].firstMatch
        XCTAssertTrue(summary.waitForExistence(timeout: 35), app.debugDescription)
        let range = app.descendants(matching: .any)["1 month"].firstMatch
        XCTAssertTrue(range.waitForExistence(timeout: 5))
        capture("Home")
        range.tap()
        let customize = app.links["Customize home"].firstMatch
        XCTAssertTrue(customize.waitForExistence(timeout: 5))
        customize.tap()
        let move = app.buttons["Move Cash Flow up"].firstMatch
        XCTAssertTrue(move.waitForExistence(timeout: 8), app.debugDescription)
        capture("Customize")
        move.tap()
        let moved = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"),
                                                object: app.buttons["Move Net Worth up"].firstMatch)
        XCTAssertEqual(XCTWaiter.wait(for: [moved], timeout: 5), .completed)
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(summary.waitForExistence(timeout: 8))
        app.links["Accounts"].firstMatch.tap()
        XCTAssertTrue(app.links["Add or import"].waitForExistence(timeout: 12))
        let institution = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Chase")).firstMatch
        XCTAssertTrue(institution.waitForExistence(timeout: 8))
        capture("Accounts")
        app.buttons["Leave sample"].firstMatch.tap()
        XCTAssertTrue(google.waitForExistence(timeout: 10))
        google.tap()
        try enterPasscode(app)
        XCTAssertTrue(app.buttons["Connect test bank"].waitForExistence(timeout: 15))
        capture("FirstAccount")
        app.buttons["Lock Fin"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Unlock Fin"].waitForExistence(timeout: 10))
        capture("Unlock")
        change.tap()
        XCTAssertTrue(google.waitForExistence(timeout: 10))
    }

    @MainActor
    func testSandboxLinkSheet() throws {
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw XCTSkip("Requires a disposable simulator with Sandbox QA sessions.")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["FIN_SANDBOX_QA"] = "1"
        app.launch()
        let change = app.buttons["Sign out to switch accounts"]
        if change.waitForExistence(timeout: 2) { change.tap() }
        let google = app.buttons["Continue with Google"]
        XCTAssertTrue(google.waitForExistence(timeout: 15))
        google.tap()
        try enterPasscode(app)
        app.links["Accounts"].firstMatch.tap()
        let manage = app.links["Bank sync and connections"].firstMatch
        XCTAssertTrue(manage.waitForExistence(timeout: 12))
        manage.tap()
        let choose = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Choose a bank in Plaid Link'")).firstMatch
        XCTAssertTrue(choose.waitForExistence(timeout: 12), app.debugDescription)
        choose.tap()
        let open = app.buttons["Open Plaid Link"]
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format:"enabled == true"), object: open)], timeout: 18), .completed)
        open.tap()
        let plaid = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] 'connect your account' OR label CONTAINS[c] 'select your institution' OR label BEGINSWITH[c] 'Continue as guest' OR label CONTAINS[c] 'uses Plaid' OR label == 'Continue'")).firstMatch
        XCTAssertTrue(plaid.waitForExistence(timeout: 18), app.debugDescription)
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.lifetime = .keepAlways
        add(capture)
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(change.waitForExistence(timeout: 12))
        change.tap()
        XCTAssertTrue(google.waitForExistence(timeout: 12))
    }

    @MainActor
    func testSandboxBank() throws {
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw XCTSkip("Requires a disposable simulator with two Sandbox QA sessions.")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["FIN_SANDBOX_QA"] = "1"
        app.launch()
        let change = app.buttons["Sign out to switch accounts"]
        let google = app.buttons["Continue with Google"]
        if change.waitForExistence(timeout: 2) { change.tap() }
        for index in 0...1 {
            XCTAssertTrue(google.waitForExistence(timeout: 15))
            google.tap()
            try enterPasscode(app)
            app.links["Accounts"].firstMatch.tap()
            let manage = app.links["Bank sync and connections"].firstMatch
            XCTAssertTrue(manage.waitForExistence(timeout: 12), app.debugDescription)
            if index == 1 { XCTAssertFalse(app.debugDescription.contains("Plaid Checking")) }
            manage.tap()
            let demo = app.buttons["Connect test bank"]
            XCTAssertTrue(demo.waitForExistence(timeout: 15), app.debugDescription)
            if index == 0 {
                demo.tap()
                let ready = app.staticTexts["Up to date"].firstMatch
                XCTAssertTrue(ready.waitForExistence(timeout: 65), app.debugDescription)
                let sync = app.buttons["Sync now"]
                for _ in 0..<2 {
                    let available = NSPredicate(format: "exists == true AND enabled == true")
                    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: available, object: sync)], timeout: 20), .completed)
                    sync.tap()
                    XCTAssertTrue(app.staticTexts["Checking Plaid Sandbox…"].firstMatch.waitForExistence(timeout: 5))
                    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: available, object: sync)], timeout: 30), .completed)
                    XCTAssertTrue(ready.exists)
                }
                app.links["View accounts"].firstMatch.tap()
                let checking = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Plaid Checking'")).firstMatch
                XCTAssertTrue(checking.waitForExistence(timeout: 12), app.debugDescription)
                XCTAssertTrue(app.debugDescription.contains("110"), app.debugDescription)
            } else {
                XCTAssertFalse(app.buttons["Disconnect"].exists)
                XCTAssertFalse(app.debugDescription.contains("Plaid Checking"))
            }
            XCUIDevice.shared.press(.home)
            app.activate()
            XCTAssertTrue(change.waitForExistence(timeout: 12))
            change.tap()
            XCTAssertTrue(google.waitForExistence(timeout: 12))
        }
    }

    @MainActor
    func testUserIsolation() throws {
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw XCTSkip("Run only with a disposable Fin QA simulator.")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        let first = UUID().uuidString
        let second = UUID().uuidString
        app.launchEnvironment["FIN_FIXTURE_IDS"] = [first,second,first,second].joined(separator: ",")
        app.launch()
        let change = app.buttons["Sign out to switch accounts"]
        let google = app.buttons["Continue with Google"]
        if change.waitForExistence(timeout: 2) { change.tap() }
        for (i, name) in ["First checking", "Second savings", "First checking", "Second savings"].enumerated() {
            XCTAssertTrue(google.waitForExistence(timeout: 15), app.debugDescription)
            google.tap()
            try enterPasscode(app)
            app.links["Accounts"].firstMatch.tap()
            XCTAssertTrue(app.links["Add or import"].firstMatch.waitForExistence(timeout: 12))
            let other = i % 2 == 0 ? "Second savings" : "First checking"
            XCTAssertFalse(app.debugDescription.contains(other))
            XCTAssertFalse(app.debugDescription.contains("Fixture checking"))
            if i < 2 {
                XCTAssertFalse(app.debugDescription.contains(name))
                addAccount(app, name, i == 0 ? "1345.67" : "2789.31")
            } else {
                let label = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", name)).firstMatch
                XCTAssertTrue(label.waitForExistence(timeout: 12), app.debugDescription)
                XCTAssertTrue(app.debugDescription.contains(i == 2 ? "1,345.67" : "2,789.31"))
                XCTAssertFalse(app.debugDescription.contains(other))
            }
            XCUIDevice.shared.press(.home)
            app.activate()
            XCTAssertTrue(change.waitForExistence(timeout: 12), app.debugDescription)
            XCTAssertFalse(app.debugDescription.contains(name))
            change.tap()
            XCTAssertTrue(google.waitForExistence(timeout: 12), app.debugDescription)
        }
    }

    @MainActor
    func testDeviceAuthentication() throws {
        // Only the isolated simulator created by the test script may change
        // fixture data. Never unlock or write to a developer's own simulator.
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw XCTSkip("Run with a disposable Fin QA simulator.")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["FIN_FIXTURE_IDS"] = UUID().uuidString
        app.launch()
        if app.buttons["Continue with Google"].waitForExistence(timeout: 3) {
            app.buttons["Continue with Google"].tap()
            try enterPasscode(app)
        } else { try unlockTestLedger(app) }
        app.links["Accounts"].firstMatch.tap()
        if app.staticTexts["Fixture checking"].firstMatch.waitForExistence(timeout: 2) {
            XCTAssertTrue(app.debugDescription.contains("4,321.09"), app.debugDescription)
            return
        }
        addAccount(app, "Fixture checking", "4321.09")
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(app.buttons["Unlock Fin"].waitForExistence(timeout: 10), app.debugDescription)
        app.terminate()
        app.launch()
        try unlockTestLedger(app)
        app.links["Accounts"].firstMatch.tap()
        let record = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Fixture checking")).firstMatch
        XCTAssertTrue(record.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(app.debugDescription.contains("4,321.09"), app.debugDescription)
    }
    #endif
    #endif
}
