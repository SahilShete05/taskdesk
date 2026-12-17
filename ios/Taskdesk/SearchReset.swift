import SwiftUI

/// A tab change or Duo fold clears the query and keyboard focus of the inline search fields.
@MainActor
final class SearchReset: ObservableObject {
    static let shared = SearchReset()
    @Published private(set) var token = 0

    func clear() { token &+= 1 }
}
