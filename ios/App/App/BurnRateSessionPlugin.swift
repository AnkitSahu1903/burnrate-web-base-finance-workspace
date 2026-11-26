import Capacitor
import Foundation
import Security

final class BurnRateViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(BurnRateSessionPlugin())
        bridge?.registerPluginInstance(BurnRateFilesPlugin())
    }
}

@objc(BurnRateFilesPlugin)
final class BurnRateFilesPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "BurnRateFilesPlugin"
    let jsName = "BurnRateFiles"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise)]

    @objc func prepare(_ call: CAPPluginCall) {
        guard let name = call.getString("name"),
              name.range(of: "^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$", options: .regularExpression) != nil,
              let encoded = call.getString("data"), let data = Data(base64Encoded: encoded) else {
            call.reject("Invalid BurnRate report.")
            return
        }
        let files = FileManager.default
        guard let caches = files.urls(for: .cachesDirectory, in: .userDomainMask).first else {
            call.reject("The report cache is unavailable.")
            return
        }
        let root = caches.appendingPathComponent("burnrate-shared-files", isDirectory: true)
        let expiry = Date().addingTimeInterval(-86_400)
        if let previous = try? files.contentsOfDirectory(at: root, includingPropertiesForKeys: [.contentModificationDateKey]) {
            for folder in previous {
                if let modified = try? folder.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
                   modified < expiry {
                    try? files.removeItem(at: folder)
                }
            }
        }
        let folder = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let report = folder.appendingPathComponent(name)
        do {
            try files.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: report, options: [.atomic, .completeFileProtection])
            call.resolve(["uri": report.absoluteString])
        } catch {
            try? files.removeItem(at: folder)
            call.reject("The report could not be prepared for sharing.")
        }
    }
}

@objc(BurnRateSessionPlugin)
final class BurnRateSessionPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "BurnRateSessionPlugin"
    let jsName = "BurnRateSession"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    private let item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "in.burnrate.app.session",
        kSecAttrAccount as String: "current"
    ]

    @objc func read(_ call: CAPPluginCall) {
        var query = item
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            call.resolve()
        } else if status == errSecSuccess, let data = result as? Data,
                  let token = String(data: data, encoding: .utf8) {
            call.resolve(["token": token])
        } else {
            call.reject("Could not read the secure BurnRate session.")
        }
    }

    @objc func write(_ call: CAPPluginCall) {
        guard let token = call.getString("token"),
              token.range(of: "^brn_[a-f0-9]{64}$", options: .regularExpression) != nil else {
            call.reject("Invalid BurnRate session.")
            return
        }
        let attributes: [String: Any] = [
            kSecValueData as String: Data(token.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        var status = SecItemUpdate(item as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(item.merging(attributes) { _, new in new } as CFDictionary, nil)
        }
        if status == errSecSuccess { call.resolve() }
        else { call.reject("Could not save the secure BurnRate session.") }
    }

    @objc func clear(_ call: CAPPluginCall) {
        let status = SecItemDelete(item as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound { call.resolve() }
        else { call.reject("Could not clear the secure BurnRate session.") }
    }
}
