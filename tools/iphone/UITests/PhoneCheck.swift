import XCTest

/// Opens Nodal in Safari on the iPhone simulator, walks through it, adds it to the Home Screen and opens it there.
/// Every step leaves a picture in /tmp/nodal-shots, because most of what can go wrong on a phone has to be seen.
final class PhoneCheck: XCTestCase {
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari"), board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let url = URL(string: "http://localhost:4173/")!, dir = "/tmp/nodal-shots"
    var n = 0
    func shot(_ name: String) { n += 1; try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: String(format: "\(dir)/%02d-\(name).png", n))) }
    func tree(_ app: XCUIApplication, _ name: String) { try? app.debugDescription.write(toFile: "\(dir)/\(name).txt", atomically: true, encoding: .utf8) }
    func press(_ e: XCUIElement, wait: Double = 5) -> Bool { guard e.waitForExistence(timeout: wait) else { return false }; if e.isHittable { e.tap() } else { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }; return true }
    /// The first of several names that is there; Apple renames these buttons from one iOS to the next.
    func pressAny(_ app: XCUIApplication, _ names: [String], wait: Double = 4) -> String? {
        let end = Date().addingTimeInterval(wait)
        repeat { for x in names { for q in [app.buttons[x], app.cells[x], app.staticTexts[x], app.menuItems[x], app.otherElements[x]] where q.firstMatch.exists { q.firstMatch.tap(); return x } } } while Date() < end
        return nil
    }
    func walk(_ app: XCUIApplication, _ where_: String) {
        let web = app.webViews.firstMatch
        shot("\(where_)-model")
        for t in ["Graph", "New", "Assistant", "More"] { _ = press(web.buttons[t].firstMatch); sleep(1); shot("\(where_)-\(t.lowercased())") }
        // The keyboard: the field being typed in has to stay above it.
        _ = press(web.buttons["Assistant"].firstMatch); sleep(1)
        let field = web.textViews.firstMatch
        if press(field) { sleep(2); shot("\(where_)-keyboard"); field.typeText("Cantilever 3 m, 10 kN at the free end"); shot("\(where_)-typed"); _ = press(web.buttons["Send"].firstMatch); sleep(2); shot("\(where_)-answer"); _ = press(web.buttons["Show the model"].firstMatch); sleep(3); shot("\(where_)-built") }
        let number = web.textFields.firstMatch
        if press(number) { sleep(2); shot("\(where_)-number-pad"); _ = pressAny(app, ["Done", "selected", "Return"], wait: 2); sleep(1); shot("\(where_)-after-keyboard") }
        XCUIDevice.shared.orientation = .landscapeLeft; sleep(3); shot("\(where_)-turned"); XCUIDevice.shared.orientation = .portrait; sleep(3); shot("\(where_)-upright")
    }
    func testNodal() {
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        safari.launch(); sleep(3); _ = pressAny(safari, ["Continue", "Not Now", "Close"], wait: 2)
        XCUIDevice.shared.system.open(url); sleep(2); shot("safari-loading")
        let there = safari.webViews.buttons["Graph"].firstMatch.waitForExistence(timeout: 60); XCTAssertTrue(there, "the phone interface is up"); sleep(3)
        // Safari's own introduction of its menu lies over the page the first time.
        shot("safari-tip"); _ = pressAny(safari, ["Close"], wait: 3); sleep(1); tree(safari, "safari")
        walk(safari, "safari")
        // Onto the Home Screen, by the menus that this iOS has.
        var path: [String] = []
        for names in [["MoreMenuButton", "Page Menu", "PageFormatMenuButton"], ["ShareButton"], ["View More"], ["Add to Home Screen"]] {
            let hit = pressAny(safari, names, wait: names == ["View More"] ? 90 : 10);         // the share sheet can be slow to fill
             path.append(hit ?? "(none of \(names))"); if hit == "Add to Home Screen" { break }; sleep(2); shot("install-step"); tree(safari, "install-\(path.count)")
        }
        let add = safari.buttons["Add"].firstMatch
        if add.waitForExistence(timeout: 5) { for _ in 0..<60 where !add.isEnabled { sleep(1) }; sleep(1); shot("install-name"); tree(safari, "install-name"); add.tap(); path.append("Add") }
        try? path.joined(separator: " > ").write(toFile: "\(dir)/install-path.txt", atomically: true, encoding: .utf8)
        sleep(3); XCUIDevice.shared.press(.home); sleep(2); shot("home"); tree(board, "home")
        let icon = board.icons["Nodal"].firstMatch
        XCTAssertTrue(icon.waitForExistence(timeout: 5), "Nodal is on the Home Screen")
        for _ in 0..<3 where !icon.isHittable { board.swipeLeft(); sleep(2) }                 // new icons go to the last page
        shot("home-icon"); icon.tap(); sleep(12); shot("app-open"); tree(board, "after-open")
        for id in ["com.apple.webapp", "com.apple.WebAppHost"] { let app = XCUIApplication(bundleIdentifier: id); if app.state == .runningForeground { tree(app, "app"); walk(app, "app"); break } }
        shot("app-end")
    }
}
